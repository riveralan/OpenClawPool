import crypto from 'node:crypto';
import { AppError } from '../utils/errors';
import {
  ChannelUpgradeOperation,
  ChannelUpgradeInstanceResult,
  ChannelUpgradeJobSnapshot
} from '../types';
import { cleanupInstanceNpmCaches, upgradeInstanceChannels } from './dockerService';

const channelUpgradeJobs = new Map<string, ChannelUpgradeJobSnapshot>();
const DEFAULT_CHANNEL_UPGRADE_BATCH_PARALLELISM = 5;
const MAX_CHANNEL_UPGRADE_BATCH_PARALLELISM = 50;
const DEFAULT_CHANNEL_UPGRADE_DETAILED_LOGGING_ENABLED = false;

/** 规范化渠道任务操作类型，确保前端按钮传入的值始终落在后端支持范围内。 */
function normalizeChannelUpgradeOperation(value: unknown): ChannelUpgradeOperation {
  return value === 'cleanup_npm_cache' ? 'cleanup_npm_cache' : 'upgrade';
}

/** 规范化渠道升级批大小，保证前端动态调整后的并发值始终落在可控范围内。 */
function normalizeChannelUpgradeBatchParallelism(value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return DEFAULT_CHANNEL_UPGRADE_BATCH_PARALLELISM;
  }
  return Math.min(parsed, MAX_CHANNEL_UPGRADE_BATCH_PARALLELISM);
}

/** 规范化详细日志开关，确保前端传入的布尔值可稳定写入任务快照。 */
function normalizeChannelUpgradeDetailedLoggingEnabled(value: unknown): boolean {
  return value === true;
}

/** 从实例结果里收集当前失败池，供前端在控制台下方展示并发失败实例。 */
function collectFailedInstanceNames(instanceResults: ChannelUpgradeInstanceResult[]): string[] {
  return instanceResults.filter((result) => result.status === 'error').map((result) => result.instanceName);
}

/** 生成渠道任务的初始实例结果，占位给前端轮询控制台使用。 */
function buildQueuedChannelUpgradeResults(
  instanceNames: string[],
  operation: ChannelUpgradeOperation
): ChannelUpgradeInstanceResult[] {
  const startedAt = new Date().toISOString();
  const queuedLabel = operation === 'cleanup_npm_cache' ? '等待服务端清理 npm 缓存' : '等待服务端执行';
  const queuedMessage = operation === 'cleanup_npm_cache' ? '任务已创建，等待后端开始删除 npm 缓存...' : '任务已创建，等待后端开始执行...';
  return instanceNames.map((instanceName) => ({
    instanceName,
    port: null,
    status: 'running',
    steps: [
      {
        step: 'queued',
        label: queuedLabel,
        status: 'running',
        message: queuedMessage,
        startedAt
      }
    ]
  }));
}

/** 生成渠道任务的部分失败提示语，便于前端区分升级与清缓存任务。 */
function buildChannelUpgradePartialFailureMessage(operation: ChannelUpgradeOperation, failedCount: number): string {
  return operation === 'cleanup_npm_cache'
    ? `共有 ${failedCount} 个实例删除 npm 缓存失败，可在失败池中查看`
    : `共有 ${failedCount} 个实例升级失败，可在失败池中选择重试`;
}

/** 根据任务操作类型选择实际执行器，复用统一的任务轮询与失败池逻辑。 */
function selectChannelUpgradeExecutor(operation: ChannelUpgradeOperation) {
  return operation === 'cleanup_npm_cache' ? cleanupInstanceNpmCaches : upgradeInstanceChannels;
}

/** 深拷贝任务快照，避免调用方直接修改内存中的任务状态。 */
function cloneChannelUpgradeJobSnapshot(snapshot: ChannelUpgradeJobSnapshot): ChannelUpgradeJobSnapshot {
  return {
    ...snapshot,
    instanceNames: [...snapshot.instanceNames],
    instanceResults: snapshot.instanceResults.map((result) => ({
      ...result,
      steps: result.steps.map((step) => ({ ...step }))
    }))
  };
}

/** 根据任务 ID 更新任务快照，供后台执行过程持续写入轮询状态。 */
function updateChannelUpgradeJobSnapshot(
  jobId: string,
  updater: (snapshot: ChannelUpgradeJobSnapshot) => ChannelUpgradeJobSnapshot
): ChannelUpgradeJobSnapshot {
  const currentSnapshot = channelUpgradeJobs.get(jobId);
  if (!currentSnapshot) {
    throw new AppError(404, 'CHANNEL_UPGRADE_JOB_NOT_FOUND', `渠道升级任务不存在: ${jobId}`);
  }
  const nextSnapshot = updater(cloneChannelUpgradeJobSnapshot(currentSnapshot));
  channelUpgradeJobs.set(jobId, nextSnapshot);
  return cloneChannelUpgradeJobSnapshot(nextSnapshot);
}

/** 从错误详情中提取实例执行结果，供失败任务在轮询接口中展示最后一步日志。 */
function extractInstanceResultsFromErrorDetails(details: unknown): ChannelUpgradeInstanceResult[] {
  if (!details || typeof details !== 'object' || !('instanceResults' in details)) {
    return [];
  }
  const instanceResults = (details as { instanceResults?: unknown }).instanceResults;
  return Array.isArray(instanceResults) ? (instanceResults as ChannelUpgradeInstanceResult[]) : [];
}

/** 读取当前仍在排队或执行中的唯一渠道升级任务，用于串行化批量升级。 */
export function getActiveChannelUpgradeJob(): ChannelUpgradeJobSnapshot | null {
  for (const snapshot of channelUpgradeJobs.values()) {
    if (snapshot.status === 'queued' || snapshot.status === 'running') {
      return cloneChannelUpgradeJobSnapshot(snapshot);
    }
  }
  return null;
}

/** 创建渠道升级任务快照，前端拿到 jobId 后即可开始轮询。 */
export function createChannelUpgradeJob(
  instanceNames: string[],
  batchParallelism?: unknown,
  detailedLoggingEnabled?: unknown,
  operation?: unknown
): ChannelUpgradeJobSnapshot {
  if (!Array.isArray(instanceNames) || instanceNames.length === 0) {
    throw new AppError(400, 'INVALID_BODY', '请至少选择一个实例');
  }
  const activeJob = getActiveChannelUpgradeJob();
  if (activeJob) {
    throw new AppError(409, 'CHANNEL_UPGRADE_JOB_ACTIVE', '当前有渠道升级任务正在执行，请等待上一批任务完成', {
      activeJob
    });
  }
  const now = new Date().toISOString();
  const normalizedOperation = normalizeChannelUpgradeOperation(operation);
  // 创建任务时先把用户输入的并发数规范化，作为第一批并发执行的默认值。
  const normalizedBatchParallelism = normalizeChannelUpgradeBatchParallelism(batchParallelism);
  // 创建任务时把详细日志开关写入快照，后续每批开始前都会按这个值决定是否执行诊断命令。
  const normalizedDetailedLoggingEnabled = normalizeChannelUpgradeDetailedLoggingEnabled(detailedLoggingEnabled);
  const snapshot: ChannelUpgradeJobSnapshot = {
    jobId: crypto.randomUUID(),
    operation: normalizedOperation,
    status: 'queued',
    instanceNames: [...instanceNames],
    instanceResults: buildQueuedChannelUpgradeResults(instanceNames, normalizedOperation),
    batchParallelism: normalizedBatchParallelism,
    detailedLoggingEnabled: normalizedDetailedLoggingEnabled,
    failedInstanceNames: [],
    createdAt: now,
    updatedAt: now
  };
  channelUpgradeJobs.set(snapshot.jobId, snapshot);
  return cloneChannelUpgradeJobSnapshot(snapshot);
}

/** 更新活动渠道升级任务的批大小，供前端在任务执行期间动态调整下一批并发。 */
export function updateChannelUpgradeJobBatchParallelism(jobId: string, batchParallelism: unknown): ChannelUpgradeJobSnapshot {
  const normalizedBatchParallelism = normalizeChannelUpgradeBatchParallelism(batchParallelism);
  // 只允许调大或调小当前活动任务的下一批并发，不影响已在执行中的批次。
  return updateChannelUpgradeJobSnapshot(jobId, (snapshot) => ({
    ...snapshot,
    batchParallelism: normalizedBatchParallelism,
    updatedAt: new Date().toISOString()
  }));
}

/** 更新活动渠道升级任务的详细日志开关，让下一批实例决定是否执行诊断日志。 */
export function updateChannelUpgradeJobDetailedLoggingEnabled(jobId: string, detailedLoggingEnabled: unknown): ChannelUpgradeJobSnapshot {
  const normalizedDetailedLoggingEnabled = normalizeChannelUpgradeDetailedLoggingEnabled(detailedLoggingEnabled);
  // 这里只更新任务快照，不影响当前已在执行中的批次。
  return updateChannelUpgradeJobSnapshot(jobId, (snapshot) => ({
    ...snapshot,
    detailedLoggingEnabled: normalizedDetailedLoggingEnabled,
    updatedAt: new Date().toISOString()
  }));
}

/** 按任务 ID 读取渠道升级任务快照，供前端轮询展示执行进度。 */
export function getChannelUpgradeJob(jobId: string): ChannelUpgradeJobSnapshot {
  const snapshot = channelUpgradeJobs.get(jobId);
  if (!snapshot) {
    throw new AppError(404, 'CHANNEL_UPGRADE_JOB_NOT_FOUND', `渠道升级任务不存在: ${jobId}`);
  }
  return cloneChannelUpgradeJobSnapshot(snapshot);
}

/** 启动后台渠道升级任务，并持续把执行进度写回内存任务快照。 */
export function startChannelUpgradeJob(jobId: string, instanceNames: string[]): void {
  // 任务启动时先标记为 running，轮询方可立即看到后台已接管。
  updateChannelUpgradeJobSnapshot(jobId, (snapshot) => ({
    ...snapshot,
    status: 'running',
    updatedAt: new Date().toISOString()
  }));

  const operation = channelUpgradeJobs.get(jobId)?.operation ?? 'upgrade';
  // 根据任务操作类型选择对应执行器，并把每一步进度写回任务快照。
  const executeChannelUpgradeJob = selectChannelUpgradeExecutor(operation);
  // 调用选中的任务执行器，统一复用轮询、成功池和失败池更新逻辑。
  void executeChannelUpgradeJob(instanceNames, {
    // 每个实例执行进度回写任务快照时，同时刷新失败池，供前端实时展示重试候选集。
    onProgress(instanceResult) {
      updateChannelUpgradeJobSnapshot(jobId, (snapshot) => {
        const nextResults = snapshot.instanceResults.map((current) =>
          current.instanceName === instanceResult.instanceName ? instanceResult : current
        );
        return {
          ...snapshot,
          status: 'running',
          instanceResults: nextResults,
          failedInstanceNames: collectFailedInstanceNames(nextResults),
          updatedAt: new Date().toISOString()
        };
      });
    },
    // 每批开始前重新读取任务快照里的并发数，确保前端动态修改后下一批立即生效。
    getBatchParallelism() {
      return channelUpgradeJobs.get(jobId)?.batchParallelism ?? DEFAULT_CHANNEL_UPGRADE_BATCH_PARALLELISM;
    },
    // 每批开始前重新读取详细日志开关，确保前端动态修改后下一批立即生效。
    getDetailedLoggingEnabled() {
      return channelUpgradeJobs.get(jobId)?.detailedLoggingEnabled ?? DEFAULT_CHANNEL_UPGRADE_DETAILED_LOGGING_ENABLED;
    }
  })
    .then((result) => {
      const failedInstanceNames = collectFailedInstanceNames(result.instanceResults);
      updateChannelUpgradeJobSnapshot(jobId, (snapshot) => ({
        ...snapshot,
        status: failedInstanceNames.length > 0 ? 'error' : 'success',
        instanceResults: result.instanceResults,
        failedInstanceNames,
        errorMessage: failedInstanceNames.length > 0 ? buildChannelUpgradePartialFailureMessage(snapshot.operation, failedInstanceNames.length) : undefined,
        updatedAt: new Date().toISOString()
      }));
    })
    .catch((error) => {
      const failedResults = extractInstanceResultsFromErrorDetails(
        error instanceof Error && 'details' in error ? (error as Error & { details?: unknown }).details : undefined
      );
      const errorMessage = error instanceof Error ? error.message : '渠道升级任务失败';
      updateChannelUpgradeJobSnapshot(jobId, (snapshot) => {
        const mergedResults =
          failedResults.length > 0
            ? snapshot.instanceResults.map((current) => {
                const matched = failedResults.find((result) => result.instanceName === current.instanceName);
                return matched || current;
              })
            : snapshot.instanceResults;
        return {
          ...snapshot,
          status: 'error',
          instanceResults: mergedResults,
          failedInstanceNames: collectFailedInstanceNames(mergedResults),
          errorMessage,
          updatedAt: new Date().toISOString()
        };
      });
    });
}
