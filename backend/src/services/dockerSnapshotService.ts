import { APP_CONFIG } from '../config';
import { DockerSnapshotRefreshTrigger, DockerSnapshotState, ManagedInstance } from '../types';
import { runCommand } from '../utils/command';
import { getServerIp } from '../utils/network';
import { getInstanceMetadataMap } from './instanceStore';
import {
  applyDockerSnapshotCountDelta,
  getDockerSnapshotState,
  listManagedInstanceSnapshots,
  markDockerSnapshotRefreshFailed,
  markDockerSnapshotRefreshRunning,
  removeManagedInstanceSnapshot,
  replaceDockerSnapshot,
  upsertManagedInstanceSnapshot
} from './dockerSnapshotStore';

interface DockerPsResultRow {
  ID?: string;
  Image?: string;
  Names?: string;
  CreatedAt?: string;
  RunningFor?: string;
  Ports?: string;
  State?: string;
  Status?: string;
  Labels?: string;
}

const DOCKER_SNAPSHOT_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
const DOCKER_SNAPSHOT_REFRESH_TIMEOUT_MS = 5 * 60 * 1000;

let dockerSnapshotRefreshPromise: Promise<DockerSnapshotState> | null = null;
let dockerSnapshotSchedulerStarted = false;

/** 读取当前实例快照列表，供实例列表接口直接使用数据库缓存。 */
export function getManagedInstancesFromSnapshot(): ManagedInstance[] {
  return listManagedInstanceSnapshots();
}

/** 读取当前 Docker 快照状态，供资源页和强制刷新接口返回最近一次后台执行状态。 */
export function getPersistedDockerSnapshotState(): DockerSnapshotState {
  return getDockerSnapshotState();
}

/** 启动后台 Docker 快照调度器：启动时先跑一次，之后每 30 分钟刷新一次。 */
export function initDockerSnapshotScheduler(): void {
  if (dockerSnapshotSchedulerStarted) {
    return;
  }
  dockerSnapshotSchedulerStarted = true;

  // 启动后先异步跑一次，尽快把现有容器状态与数量写入数据库。
  void queueDockerSnapshotRefresh('startup');

  const timer = setInterval(() => {
    // 定时任务只负责投递刷新请求，真正的串行执行由队列锁统一控制。
    void queueDockerSnapshotRefresh('scheduled');
  }, DOCKER_SNAPSHOT_REFRESH_INTERVAL_MS);
  timer.unref?.();
}

/** 强制提交一次 Docker 快照刷新；若当前已有任务在跑，则直接返回当前运行态。 */
export function queueDockerSnapshotRefresh(trigger: DockerSnapshotRefreshTrigger = 'manual'): Promise<DockerSnapshotState> {
  if (dockerSnapshotRefreshPromise) {
    return Promise.resolve(getDockerSnapshotState());
  }

  const startedAt = new Date().toISOString();
  // 刷新入队后立即把状态改成 running，便于前端立刻看到后台已经接单。
  markDockerSnapshotRefreshRunning(trigger, startedAt);

  const task = executeDockerSnapshotRefresh(trigger);
  dockerSnapshotRefreshPromise = task.finally(() => {
    dockerSnapshotRefreshPromise = null;
  });
  return Promise.resolve(getDockerSnapshotState());
}

/** 创建实例成功后补写当前实例快照，并异步拉起全量刷新同步总容器数。 */
export function syncManagedInstanceSnapshotAfterCreate(instance: ManagedInstance): void {
  const snapshotAt = new Date().toISOString();
  upsertManagedInstanceSnapshot(instance, snapshotAt);
  applyDockerSnapshotCountDelta(1, 1);
  // 创建后补发后台刷新，确保外部新增/状态变化也能和当前快照重新对齐。
  void queueDockerSnapshotRefresh('instance_create');
}

/** 删除实例成功后移除本地快照，并异步拉起全量刷新同步剩余容器状态。 */
export function syncManagedInstanceSnapshotAfterDelete(name: string): void {
  removeManagedInstanceSnapshot(name);
  applyDockerSnapshotCountDelta(-1, -1);
  // 删除后补发后台刷新，确保总容器数与实例状态最终和 Docker 实际结果一致。
  void queueDockerSnapshotRefresh('instance_delete');
}

async function executeDockerSnapshotRefresh(trigger: DockerSnapshotRefreshTrigger): Promise<DockerSnapshotState> {
  try {
    const startedAt = Date.now();
    const dockerSnapshot = await collectDockerSnapshotFromDocker();
    const refreshedAt = new Date().toISOString();
    const state = replaceDockerSnapshot(dockerSnapshot.instances, dockerSnapshot.totalContainers, trigger, refreshedAt);
    console.info(
      `[docker.snapshot.refresh] done trigger=${trigger} elapsedMs=${Date.now() - startedAt} totalContainers=${dockerSnapshot.totalContainers} managedContainers=${dockerSnapshot.instances.length}`
    );
    return state;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Docker 快照刷新失败';
    const finishedAt = new Date().toISOString();
    console.info(`[docker.snapshot.refresh] failed trigger=${trigger} message="${message}"`);
    return markDockerSnapshotRefreshFailed(trigger, finishedAt, message);
  }
}

async function runDockerSnapshotCommand(args: string[]) {
  return runCommand('docker', args, {
    allowNonZeroExit: false,
    timeoutMs: DOCKER_SNAPSHOT_REFRESH_TIMEOUT_MS
  });
}

async function collectDockerSnapshotFromDocker(): Promise<{ totalContainers: number; instances: ManagedInstance[] }> {
  const result = await runDockerSnapshotCommand(['ps', '-a', '--format', '{{json .}}']);
  const rows = parsePsResultRows(result.stdout);
  const serverIp = getServerIp();
  const metadataMap = await getInstanceMetadataMap();
  const instances: ManagedInstance[] = [];
  for (const row of rows) {
    const labels = parsePsLabels(row.Labels);
    if (!isManagedLabels(labels)) {
      continue;
    }
    const parsedPorts = parsePsPorts(row.Ports);
    const name = row.Names?.trim() || 'unknown';
    const metadata = metadataMap[name];
    instances.push({
      name,
      containerId: row.ID?.slice(0, 12) || '',
      image: row.Image || APP_CONFIG.imageName,
      status: normalizePsState(row.State),
      port: parsedPorts.port,
      relayPort: parsedPorts.relayPort,
      accessUrl: parsedPorts.port ? `http://${serverIp}:${parsedPorts.port}` : null,
      createdAt: metadata?.createdAt || normalizePsCreatedAt(row.CreatedAt),
      startedAt: null,
      uptime: formatPsUptime(row),
      labels,
      ...(metadata?.owner ? { owner: metadata.owner } : {}),
      ...(metadata?.random_code ? { random_code: metadata.random_code } : {})
    });
  }
  return {
    totalContainers: rows.length,
    instances: instances.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  };
}

function parsePsResultRows(stdout: string): DockerPsResultRow[] {
  if (!stdout) {
    return [];
  }
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as DockerPsResultRow);
}

function parsePsLabels(raw?: string): Record<string, string> {
  if (!raw) {
    return {};
  }
  const labels: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) {
      continue;
    }
    const separatorIndex = item.indexOf('=');
    if (separatorIndex < 0) {
      labels[item] = '';
      continue;
    }
    const key = item.slice(0, separatorIndex).trim();
    const value = item.slice(separatorIndex + 1).trim();
    if (key) {
      labels[key] = value;
    }
  }
  return labels;
}

function isManagedLabels(labels?: Record<string, string>): boolean {
  return labels?.app === APP_CONFIG.managedLabels.app && labels?.service === APP_CONFIG.managedLabels.service;
}

function normalizePsState(state?: string): ManagedInstance['status'] {
  switch ((state || '').toLowerCase()) {
    case 'created':
      return 'created';
    case 'running':
      return 'running';
    case 'restarting':
      return 'restarting';
    case 'removing':
      return 'removing';
    case 'paused':
      return 'paused';
    case 'exited':
      return 'exited';
    case 'dead':
      return 'dead';
    default:
      return 'unknown';
  }
}

function parsePsPorts(raw?: string): { port: number | null; relayPort: number | null } {
  if (!raw) {
    return { port: null, relayPort: null };
  }
  const ports = { port: null as number | null, relayPort: null as number | null };
  const matches = raw.matchAll(/(\d+)->(\d+)\/tcp/g);
  for (const match of matches) {
    const hostPort = Number(match[1]);
    const containerPort = Number(match[2]);
    if (containerPort === APP_CONFIG.containerPort) {
      ports.port = hostPort;
      continue;
    }
    if (containerPort === APP_CONFIG.relayPort) {
      ports.relayPort = hostPort;
    }
  }
  return ports;
}

function formatPsUptime(row: DockerPsResultRow): string {
  if (normalizePsState(row.State) !== 'running') {
    return '-';
  }
  if (row.Status && /^Up\s+/i.test(row.Status)) {
    return row.Status.replace(/^Up\s+/i, '').split(' (')[0].trim();
  }
  return row.RunningFor?.trim() || '-';
}

function normalizePsCreatedAt(raw?: string): string {
  if (!raw) {
    return new Date().toISOString();
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}
