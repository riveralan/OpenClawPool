import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { APP_CONFIG } from '../config';
import { ChannelUpgradeInstanceResult, ChannelUpgradeStepLog, ManagedInstance } from '../types';
import { findNextAvailablePortPair } from '../utils/port';
import { runCommand } from '../utils/command';
import { AppError } from '../utils/errors';
import { getServerIp } from '../utils/network';
import { normalizeInstanceName, validateInstanceName } from '../utils/validators';
import { hasRandomCode, listInstanceMetadataPorts, removeInstanceMetadata, upsertInstanceMetadata } from './instanceStore';
import { getCreateInstanceNextPort, setCreateInstanceNextPort } from './settingsStore';
import {
  getManagedInstancesFromSnapshot,
  getPersistedDockerSnapshotState,
  syncManagedInstanceSnapshotAfterCreate,
  syncManagedInstanceSnapshotAfterDelete
} from './dockerSnapshotService';

interface DockerInspectResult {
  Id: string;
  Name: string;
  Created: string;
  Config?: {
    Image?: string;
    Labels?: Record<string, string>;
  };
  State?: {
    Status?: ManagedInstance['status'];
    StartedAt?: string;
  };
  NetworkSettings?: {
    Ports?: Record<string, Array<{ HostPort: string }> | null>;
  };
}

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

interface ManagedDockerSnapshotRow {
  id: string;
  image: string;
  name: string;
  createdAt: string;
  uptime: string;
  status: ManagedInstance['status'];
  labels: Record<string, string>;
  port: number | null;
  relayPort: number | null;
}

interface DockerPsSnapshot {
  totalContainers: number;
  managedRows: ManagedDockerSnapshotRow[];
}

interface DockerCommandOptions {
  allowNonZeroExit?: boolean;
  timeoutMs?: number;
}

let createLock: Promise<void> = Promise.resolve();
const DOCKER_PS_SNAPSHOT_TTL_MS = 10000;
const CHANNEL_UPGRADE_PLUGIN_CONFIG = {
  entries: {
    'wecom-openclaw-plugin': {
      enabled: true
    }
  },
  installs: {
    'wecom-openclaw-plugin': {
      source: 'npm',
      spec: '@wecom/wecom-openclaw-plugin',
      installPath: '/home/node/.openclaw/extensions/wecom-openclaw-plugin',
      version: '1.0.11',
      resolvedName: '@wecom/wecom-openclaw-plugin',
      resolvedVersion: '1.0.11',
      resolvedSpec: '@wecom/wecom-openclaw-plugin@1.0.11',
      integrity: 'sha512-TqyWvi8AxPyii/fUZk/rVR4a5jXl6PHte6wuqgtbrWXFoOfYyKtnyjmtGJk3/kf1ZOjgHu2N6lfhz5fA6bTCyw==',
      shasum: '188b313b0413498d10a53b6112b4dc1284b9b1f5',
      resolvedAt: '2026-03-17T08:06:53.284Z',
      installedAt: '2026-03-17T08:07:03.930Z'
    }
  }
} as const;
let dockerPsSnapshotCache: {
  value: DockerPsSnapshot | null;
  expiresAt: number;
  promise: Promise<DockerPsSnapshot> | null;
} = {
  value: null,
  expiresAt: 0,
  promise: null
};

async function withCreateLock<T>(fn: () => Promise<T>): Promise<T> {
  const task = createLock.then(fn, fn);
  createLock = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

async function docker(args: string[], options: DockerCommandOptions = {}) {
  return runCommand('docker', args, {
    timeoutMs: options.timeoutMs ?? 30000,
    allowNonZeroExit: options.allowNonZeroExit
  });
}

/** 读取并缓存 Docker 全量 `ps` 快照，供列表与统计接口共享。 */
async function getDockerPsSnapshot(): Promise<DockerPsSnapshot> {
  const now = Date.now();
  if (dockerPsSnapshotCache.value && dockerPsSnapshotCache.expiresAt > now) {
    return dockerPsSnapshotCache.value;
  }
  if (dockerPsSnapshotCache.promise) {
    return dockerPsSnapshotCache.promise;
  }

  const loadPromise = (async () => {
    const result = await docker(['ps', '-a', '--format', '{{json .}}']);
    const rows = parsePsResultRows(result.stdout);
    const managedRows: ManagedDockerSnapshotRow[] = [];
    for (const row of rows) {
      const labels = parsePsLabels(row.Labels);
      if (!isManagedLabels(labels)) {
        continue;
      }
      const parsedPorts = parsePsPorts(row.Ports);
      managedRows.push({
        id: row.ID?.slice(0, 12) || '',
        image: row.Image || APP_CONFIG.imageName,
        name: row.Names?.trim() || 'unknown',
        createdAt: normalizePsCreatedAt(row.CreatedAt),
        uptime: formatPsUptime(row),
        status: normalizePsState(row.State),
        labels,
        port: parsedPorts.port,
        relayPort: parsedPorts.relayPort
      });
    }
    const snapshot = {
      totalContainers: rows.length,
      managedRows
    };
    dockerPsSnapshotCache = {
      value: snapshot,
      expiresAt: Date.now() + DOCKER_PS_SNAPSHOT_TTL_MS,
      promise: null
    };
    return snapshot;
  })();

  dockerPsSnapshotCache.promise = loadPromise;
  return loadPromise.finally(() => {
    dockerPsSnapshotCache.promise = null;
  });
}

/** 主动失效共享的 Docker `ps` 快照，确保创建/删除后下一次读取拿到最新结果。 */
export function invalidateDockerPsSnapshot(): void {
  dockerPsSnapshotCache = {
    value: null,
    expiresAt: 0,
    promise: null
  };
}

/** 根据实例名和端口构造渠道升级所需的宿主机目录路径。 */
function buildChannelUpgradePaths(instanceName: string, port: number) {
  const instanceDir = path.join(APP_CONFIG.instanceRoot, String(port));
  const configDir = path.join(instanceDir, '.openclaw');
  const extensionsDir = path.join(configDir, 'extensions');
  const pluginDir = path.join(extensionsDir, 'wecom-openclaw-plugin');
  const npmDir = path.join(extensionsDir, '.npm');
  const templateRoot = path.join(APP_CONFIG.instanceRoot, '_template', 'v2', 'extensions');
  const templatePluginDir = path.join(templateRoot, 'wecom-openclaw-plugin');
  const templateNpmDir = path.join(templateRoot, '.npm');
  const openclawConfigPath = path.join(configDir, 'openclaw.json');
  return {
    instanceName,
    port,
    configDir,
    extensionsDir,
    pluginDir,
    npmDir,
    templatePluginDir,
    templateNpmDir,
    openclawConfigPath
  };
}

/** 生成单条渠道升级步骤日志，供前端控制台面板按顺序展示。 */
function createChannelUpgradeStepLog(
  step: string,
  label: string,
  status: ChannelUpgradeStepLog['status'],
  message: string,
  extra?: Pick<ChannelUpgradeStepLog, 'startedAt' | 'endedAt' | 'stdout' | 'stderr'>
): ChannelUpgradeStepLog {
  return {
    step,
    label,
    status,
    message,
    ...extra
  };
}

/** 基于当前日志数组生成可安全返回给轮询接口的实例执行快照。 */
function createChannelUpgradeInstanceSnapshot(
  instanceName: string,
  port: number | null,
  status: ChannelUpgradeInstanceResult['status'],
  logs: ChannelUpgradeStepLog[]
): ChannelUpgradeInstanceResult {
  return {
    instanceName,
    port,
    status,
    steps: logs.map((item) => ({ ...item }))
  };
}

type ChannelUpgradeProgressListener = (snapshot: ChannelUpgradeInstanceResult) => void;

interface ChannelUpgradeExecutionOptions {
  onProgress?: ChannelUpgradeProgressListener;
  getBatchParallelism?: () => number;
  getDetailedLoggingEnabled?: () => boolean;
}

/** 规范化单次批量升级的并发数，避免任务执行器一次拉起过多实例升级。 */
function normalizeChannelUpgradeBatchParallelism(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return 1;
  }
  return Math.min(parsed, 50);
}

/** 从实例任务异常中提取可回显到控制台的失败结果，确保并发场景下失败实例能进入失败池。 */
function extractChannelUpgradeInstanceResultFromError(
  instanceName: string,
  error: unknown,
  fallbackLabel: string,
  fallbackMessage: string
): ChannelUpgradeInstanceResult {
  if (error && typeof error === 'object' && 'details' in error) {
    const details = (error as { details?: unknown }).details;
    if (details && typeof details === 'object' && 'instanceResults' in details) {
      const instanceResults = (details as { instanceResults?: unknown }).instanceResults;
      if (Array.isArray(instanceResults) && instanceResults.length > 0) {
        const matchedResult = instanceResults.find((result): result is ChannelUpgradeInstanceResult => {
          return !!result && typeof result === 'object' && 'instanceName' in result && (result as { instanceName?: unknown }).instanceName === instanceName;
        });
        if (matchedResult) {
          return matchedResult;
        }
      }
    }
  }
  return createChannelUpgradeInstanceSnapshot(
    instanceName,
    null,
    'error',
    [createChannelUpgradeStepLog('unexpected_error', fallbackLabel, 'error', error instanceof Error ? error.message : fallbackMessage)]
  );
}

/** 规范化单批实例是否开启详细日志，避免任务执行器读到非布尔值。 */
function normalizeChannelUpgradeDetailedLoggingEnabled(value: unknown): boolean {
  return value === true;
}

/** 校验渠道升级所需的实例目录与模板目录是否存在。 */
function ensureChannelUpgradePaths(
  paths: ReturnType<typeof buildChannelUpgradePaths>,
  logs: ChannelUpgradeStepLog[]
): void {
  const checks: Array<{
    step: string;
    label: string;
    ok: boolean;
    code: string;
    successMessage: string;
    failureMessage: string;
  }> = [
    {
      step: 'check_config_dir',
      label: '校验实例配置目录',
      ok: fs.existsSync(paths.configDir) && fs.statSync(paths.configDir).isDirectory(),
      code: 'INSTANCE_CONFIG_DIR_NOT_FOUND',
      successMessage: `实例配置目录存在: ${paths.configDir}`,
      failureMessage: `实例配置目录不存在: ${paths.configDir}`
    },
    {
      step: 'check_extensions_dir',
      label: '校验实例扩展目录',
      ok: fs.existsSync(paths.extensionsDir) && fs.statSync(paths.extensionsDir).isDirectory(),
      code: 'INSTANCE_EXTENSIONS_DIR_NOT_FOUND',
      successMessage: `实例扩展目录存在: ${paths.extensionsDir}`,
      failureMessage: `实例扩展目录不存在: ${paths.extensionsDir}`
    },
    {
      step: 'check_template_plugin_dir',
      label: '校验模板插件目录',
      ok: fs.existsSync(paths.templatePluginDir) && fs.statSync(paths.templatePluginDir).isDirectory(),
      code: 'TEMPLATE_PLUGIN_DIR_NOT_FOUND',
      successMessage: `模板插件目录存在: ${paths.templatePluginDir}`,
      failureMessage: `模板插件目录不存在: ${paths.templatePluginDir}`
    },
    {
      step: 'check_template_npm_dir',
      label: '校验模板 npm 目录',
      ok: fs.existsSync(paths.templateNpmDir) && fs.statSync(paths.templateNpmDir).isDirectory(),
      code: 'TEMPLATE_NPM_DIR_NOT_FOUND',
      successMessage: `模板 npm 目录存在: ${paths.templateNpmDir}`,
      failureMessage: `模板 npm 目录不存在: ${paths.templateNpmDir}`
    },
    {
      step: 'check_openclaw_config',
      label: '校验实例配置文件',
      ok: fs.existsSync(paths.openclawConfigPath) && fs.statSync(paths.openclawConfigPath).isFile(),
      code: 'INSTANCE_CONFIG_NOT_FOUND',
      successMessage: `实例配置文件存在: ${paths.openclawConfigPath}`,
      failureMessage: `实例配置文件不存在: ${paths.openclawConfigPath}`
    }
  ];
  for (const item of checks) {
    logs.push(
      createChannelUpgradeStepLog(
        item.step,
        item.label,
        item.ok ? 'success' : 'error',
        item.ok ? item.successMessage : item.failureMessage
      )
    );
    if (!item.ok) {
      throw new AppError(404, item.code, item.failureMessage, {
        instanceName: paths.instanceName,
        port: paths.port,
        instanceResults: [
          {
            instanceName: paths.instanceName,
            port: paths.port,
            status: 'error',
            steps: logs
          }
        ]
      });
    }
  }
}

/** 执行渠道升级中的单条 Docker 命令，返回原始结果供上层统一记录成功/失败日志。 */
async function runChannelUpgradeDockerStep(
  instanceName: string,
  args: string[],
  timeoutMs = 30000
): Promise<Awaited<ReturnType<typeof docker>>> {
  return docker(args, {
    allowNonZeroExit: true,
    timeoutMs
  });
}

/** 删除单个实例宿主机上的 npm 缓存目录，并把结果写入步骤日志。 */
function cleanupInstanceHostNpmCache(
  paths: ReturnType<typeof buildChannelUpgradePaths>,
  logs: ChannelUpgradeStepLog[]
): void {
  const hostNpmDirExistsBeforeCleanup = fs.existsSync(paths.npmDir);
  fs.rmSync(paths.npmDir, { recursive: true, force: true });
  logs.push(
    createChannelUpgradeStepLog(
      'cleanup_host_npm_cache',
      '清理宿主机 npm 缓存',
      'success',
      hostNpmDirExistsBeforeCleanup ? `已删除宿主机缓存目录: ${paths.npmDir}` : `宿主机缓存目录不存在，已跳过删除: ${paths.npmDir}`
    )
  );
}

/** 删除单个实例容器内的 npm 缓存目录，并在失败时抛出结构化异常。 */
async function cleanupInstanceContainerNpmCache(
  instanceName: string,
  port: number,
  logs: ChannelUpgradeStepLog[]
): Promise<void> {
  const cleanupContainerNpmCacheResult = await runChannelUpgradeDockerStep(
    instanceName,
    ['exec', '-u', 'root', instanceName, 'rm', '-rf', '/home/node/.npm'],
    120000
  );
  logs.push(
    createChannelUpgradeStepLog(
      'cleanup_container_npm_cache',
      '清理容器 npm 缓存',
      cleanupContainerNpmCacheResult.code === 0 ? 'success' : 'error',
      cleanupContainerNpmCacheResult.code === 0 ? '已删除容器缓存目录: /home/node/.npm' : `清理容器缓存目录失败，exitCode=${cleanupContainerNpmCacheResult.code}`,
      {
        stdout: cleanupContainerNpmCacheResult.stdout || undefined,
        stderr: cleanupContainerNpmCacheResult.stderr || undefined
      }
    )
  );
  if (cleanupContainerNpmCacheResult.code !== 0) {
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '执行删除 npm 缓存失败，步骤 cleanup_container_npm_cache 执行异常', {
      instanceName,
      port,
      step: 'cleanup_container_npm_cache',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }
}

/** 覆盖实例 openclaw.json 中的 plugins 节点，其余节点保持原样。 */
function replaceInstancePluginConfig(
  paths: ReturnType<typeof buildChannelUpgradePaths>,
  logs: ChannelUpgradeStepLog[]
): void {
  const rawConfig = fs.readFileSync(paths.openclawConfigPath, 'utf8');
  const parsedConfig = JSON.parse(rawConfig) as Record<string, unknown>;
  parsedConfig.plugins = JSON.parse(JSON.stringify(CHANNEL_UPGRADE_PLUGIN_CONFIG)) as Record<string, unknown>;
  fs.writeFileSync(paths.openclawConfigPath, JSON.stringify(parsedConfig, null, 2));
  logs.push(createChannelUpgradeStepLog('update_plugins_config', '更新 plugins 节点', 'success', '已仅替换 plugins 节点'));
}

/** 对单个实例执行渠道升级的文件替换与容器命令，并在每个步骤后上报当前进度。 */
async function upgradeSingleInstanceChannel(
  instanceName: string,
  onProgress?: ChannelUpgradeProgressListener,
  detailedLoggingEnabled = false
): Promise<ChannelUpgradeInstanceResult> {
  const logs: ChannelUpgradeStepLog[] = [];
  /** 基于当前日志生成实例执行快照，供外部轮询任务实时查看。 */
  const reportProgress = (status: ChannelUpgradeInstanceResult['status']) => {
    onProgress?.(createChannelUpgradeInstanceSnapshot(instanceName, currentPort, status, logs));
  };
  let currentPort: number | null = null;
  const port = await getInstancePortByName(instanceName);
  if (port == null) {
    throw new AppError(404, 'INSTANCE_NOT_FOUND', `实例不存在或非管理实例: ${instanceName}`, {
      instanceName,
      instanceResults: [
        {
          instanceName,
          port: null,
          status: 'error',
          steps: [createChannelUpgradeStepLog('resolve_instance_port', '定位实例端口', 'error', `实例不存在或非管理实例: ${instanceName}`)]
        }
      ]
    });
  }
  currentPort = port;
  logs.push(createChannelUpgradeStepLog('resolve_instance_port', '定位实例端口', 'success', `已定位实例端口: ${port}`));
  // 每次关键步骤完成后都上报一次进度，供任务轮询接口返回最新控制台内容。
  reportProgress('running');
  const paths = buildChannelUpgradePaths(instanceName, port);
  // 先校验升级所需目录与模板目录，避免执行到中途再失败。
  ensureChannelUpgradePaths(paths, logs);
  // 校验通过后立即同步当前日志，避免前端一直停留在排队状态。
  reportProgress('running');

  // 先完成宿主机目录替换，为后续容器内命令提供完整文件。
  const pluginDirExistsBeforeRemove = fs.existsSync(paths.pluginDir);
  fs.rmSync(paths.pluginDir, { recursive: true, force: true });
  logs.push(
    createChannelUpgradeStepLog(
      'remove_old_plugin_dir',
      '删除旧插件目录',
      'success',
      pluginDirExistsBeforeRemove ? `已删除旧插件目录: ${paths.pluginDir}` : `旧插件目录不存在，已跳过删除: ${paths.pluginDir}`
    )
  );
  // 删除旧插件目录后刷新进度，便于控制台定位当前执行阶段。
  reportProgress('running');
  fs.cpSync(paths.templatePluginDir, paths.pluginDir, { recursive: true });
  logs.push(
    createChannelUpgradeStepLog(
      'copy_template_plugin_dir',
      '复制模板插件目录',
      'success',
      `已从 ${paths.templatePluginDir} 复制到 ${paths.pluginDir}`
    )
  );
  // 复制插件目录后刷新进度，供轮询界面更新控制台。
  reportProgress('running');
  fs.cpSync(paths.templateNpmDir, paths.npmDir, { recursive: true });
  logs.push(
    createChannelUpgradeStepLog(
      'copy_template_npm_dir',
      '复制模板 npm 目录',
      'success',
      `已从 ${paths.templateNpmDir} 复制到 ${paths.npmDir}`
    )
  );
  // 复制 npm 模板目录后刷新进度，避免长步骤前页面无变化。
  reportProgress('running');
  // 只替换 plugins 节点，保持其他配置节点不变。
  replaceInstancePluginConfig(paths, logs);
  // 配置文件更新完成后刷新进度，让控制台展示到最新宿主机改动。
  reportProgress('running');

  // 记录并执行容器内 npm 缓存重建步骤。
  // 这里改为宿主机 docker cp 直接拷贝，避免容器内递归 cp 在大缓存目录上被异常中断。
  const clearNpmCacheResult = await runChannelUpgradeDockerStep(
    instanceName,
    ['exec', '-u', 'root', instanceName, 'rm', '-rf', '/home/node/.npm'],
    120000
  );
  if (clearNpmCacheResult.code !== 0) {
    logs.push(
      createChannelUpgradeStepLog(
        'copy_npm_cache',
        '复制容器内 npm 缓存',
        'error',
        `清理 /home/node/.npm 失败，exitCode=${clearNpmCacheResult.code}`,
        {
          stdout: clearNpmCacheResult.stdout || undefined,
          stderr: clearNpmCacheResult.stderr || undefined
        }
      )
    );
    reportProgress('error');
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 copy_npm_cache 执行异常', {
      instanceName,
      port,
      step: 'copy_npm_cache',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }
  // 清理旧目录后再执行 docker cp，确保目标路径固定为 /home/node/.npm 而不是嵌套目录。
  const copyNpmCacheResult = await docker(['cp', paths.npmDir, `${instanceName}:/home/node/.npm`], {
    allowNonZeroExit: true,
    timeoutMs: 300000
  });
  logs.push(
    createChannelUpgradeStepLog(
      'copy_npm_cache',
      '复制容器内 npm 缓存',
      copyNpmCacheResult.code === 0 ? 'success' : 'error',
      copyNpmCacheResult.code === 0
        ? `已通过 docker cp 将 ${paths.npmDir} 复制到 /home/node/.npm`
        : `复制 /home/node/.npm 失败，exitCode=${copyNpmCacheResult.code}`,
      {
        stdout: copyNpmCacheResult.stdout || undefined,
        stderr: copyNpmCacheResult.stderr || undefined
      }
    )
  );
  // 容器内 npm 缓存复制步骤完成后刷新进度。
  reportProgress(copyNpmCacheResult.code === 0 ? 'running' : 'error');
  if (copyNpmCacheResult.code !== 0) {
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 copy_npm_cache 执行异常', {
      instanceName,
      port,
      step: 'copy_npm_cache',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }

  // 记录并执行容器目录权限修正步骤。
  const chownResult = await runChannelUpgradeDockerStep(instanceName, [
    'exec',
    '-u',
    'root',
    instanceName,
    'chown',
    '-R',
    '1000:1000',
    '/home/node/.npm',
    '/usr/local/lib/node_modules',
    '/usr/local/bin',
    '/app'
  ], 600000);
  logs.push(
    createChannelUpgradeStepLog(
      'chown_runtime_dirs',
      '修正容器目录权限',
      chownResult.code === 0 ? 'success' : 'error',
      chownResult.code === 0 ? '已修正运行目录权限' : `修正运行目录权限失败，exitCode=${chownResult.code}`,
      {
        stdout: chownResult.stdout || undefined,
        stderr: chownResult.stderr || undefined
      }
    )
  );
  // 权限修正完成后刷新进度，让轮询结果继续向前推进。
  reportProgress(chownResult.code === 0 ? 'running' : 'error');
  if (chownResult.code !== 0) {
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 chown_runtime_dirs 执行异常', {
      instanceName,
      port,
      step: 'chown_runtime_dirs',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }

  if (detailedLoggingEnabled) {
    // 仅在开启详细日志时读取 npm registry，便于控制台确认当前容器的下载源配置。
    const npmRegistryResult = await runChannelUpgradeDockerStep(instanceName, ['exec', instanceName, 'npm', 'config', 'get', 'registry']);
    logs.push(
      createChannelUpgradeStepLog(
        'inspect_npm_registry',
        '检查 npm registry',
        npmRegistryResult.code === 0 ? 'success' : 'error',
        npmRegistryResult.code === 0 ? '已获取 npm registry' : `读取 npm registry 失败，exitCode=${npmRegistryResult.code}`,
        {
          stdout: npmRegistryResult.stdout || undefined,
          stderr: npmRegistryResult.stderr || undefined
        }
      )
    );
    reportProgress(npmRegistryResult.code === 0 ? 'running' : 'error');
    if (npmRegistryResult.code !== 0) {
      throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 inspect_npm_registry 执行异常', {
        instanceName,
        port,
        step: 'inspect_npm_registry',
        instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
      });
    }

    // 仅在开启详细日志时读取 npm 版本，确认当前容器内 npm 可用且版本符合预期。
    const npmVersionResult = await runChannelUpgradeDockerStep(instanceName, ['exec', instanceName, 'npm', '--version']);
    logs.push(
      createChannelUpgradeStepLog(
        'inspect_npm_version',
        '检查 npm 版本',
        npmVersionResult.code === 0 ? 'success' : 'error',
        npmVersionResult.code === 0 ? '已获取 npm 版本' : `读取 npm 版本失败，exitCode=${npmVersionResult.code}`,
        {
          stdout: npmVersionResult.stdout || undefined,
          stderr: npmVersionResult.stderr || undefined
        }
      )
    );
    reportProgress(npmVersionResult.code === 0 ? 'running' : 'error');
    if (npmVersionResult.code !== 0) {
      throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 inspect_npm_version 执行异常', {
        instanceName,
        port,
        step: 'inspect_npm_version',
        instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
      });
    }

    // 仅在开启详细日志时读取 npm 可执行路径，确认当前容器实际调用的是哪一个 npm。
    const whichNpmResult = await runChannelUpgradeDockerStep(instanceName, ['exec', instanceName, 'sh', '-lc', 'which npm']);
    logs.push(
      createChannelUpgradeStepLog(
        'inspect_npm_binary',
        '检查 npm 路径',
        whichNpmResult.code === 0 ? 'success' : 'error',
        whichNpmResult.code === 0 ? '已获取 npm 路径' : `读取 npm 路径失败，exitCode=${whichNpmResult.code}`,
        {
          stdout: whichNpmResult.stdout || undefined,
          stderr: whichNpmResult.stderr || undefined
        }
      )
    );
    reportProgress(whichNpmResult.code === 0 ? 'running' : 'error');
    if (whichNpmResult.code !== 0) {
      throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 inspect_npm_binary 执行异常', {
        instanceName,
        port,
        step: 'inspect_npm_binary',
        instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
      });
    }
  }

  // 记录并执行 mcporter 全局安装步骤；是否带 verbose 由前端详细日志开关决定。
  const installMcporterResult = await runChannelUpgradeDockerStep(
    instanceName,
    ['exec', instanceName, 'npm', 'install', '-g', 'mcporter', ...(detailedLoggingEnabled ? ['--verbose'] : []), '--offline'],
    300000
  );
  logs.push(
    createChannelUpgradeStepLog(
      'install_mcporter',
      '安装 mcporter',
      installMcporterResult.code === 0 ? 'success' : 'error',
      installMcporterResult.code === 0
        ? `已完成 npm install -g mcporter${detailedLoggingEnabled ? ' --verbose' : ''} --offline`
        : `安装 mcporter 失败，exitCode=${installMcporterResult.code}`,
      {
        stdout: installMcporterResult.stdout || undefined,
        stderr: installMcporterResult.stderr || undefined
      }
    )
  );
  // 安装 mcporter 是耗时最长的步骤，完成后立即刷新进度。
  reportProgress(installMcporterResult.code === 0 ? 'running' : 'error');
  if (installMcporterResult.code !== 0) {
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 install_mcporter 执行异常', {
      instanceName,
      port,
      step: 'install_mcporter',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }

  // 调用宿主机缓存清理步骤，确保升级结束后实例目录不残留 .npm 缓存。
  cleanupInstanceHostNpmCache(paths, logs);
  // 宿主机缓存清理完成后同步进度，让控制台能展示到实例收尾阶段。
  reportProgress('running');

  // 调用容器缓存清理步骤，确保实例运行目录不再保留 /home/node/.npm。
  await cleanupInstanceContainerNpmCache(instanceName, port, logs);
  // 容器缓存清理结束后刷新进度，再进入实例重启步骤。
  reportProgress('running');

  // 清理缓存后再重启容器，确保实例回到运行态时不再保留旧缓存目录。
  const restartContainerResult = await runChannelUpgradeDockerStep(instanceName, ['restart', instanceName], 60000);
  logs.push(
    createChannelUpgradeStepLog(
      'restart_container',
      '重启容器',
      restartContainerResult.code === 0 ? 'success' : 'error',
      restartContainerResult.code === 0 ? '已完成容器重启' : `容器重启失败，exitCode=${restartContainerResult.code}`,
      {
        stdout: restartContainerResult.stdout || undefined,
        stderr: restartContainerResult.stderr || undefined
      }
    )
  );
  // 重启步骤完成后再上报最终执行结果，供任务轮询接口返回实例完成态。
  reportProgress(restartContainerResult.code === 0 ? 'success' : 'error');
  if (restartContainerResult.code !== 0) {
    throw new AppError(500, 'CHANNEL_UPGRADE_COMMAND_FAILED', '渠道升级失败，步骤 restart_container 执行异常', {
      instanceName,
      port,
      step: 'restart_container',
      instanceResults: [createChannelUpgradeInstanceSnapshot(instanceName, port, 'error', logs)]
    });
  }

  return createChannelUpgradeInstanceSnapshot(instanceName, port, 'success', logs);
}

/** 对单个实例执行 npm 缓存清理，并在每个步骤后上报当前进度。 */
async function cleanupSingleInstanceNpmCache(
  instanceName: string,
  onProgress?: ChannelUpgradeProgressListener
): Promise<ChannelUpgradeInstanceResult> {
  const logs: ChannelUpgradeStepLog[] = [];
  /** 基于当前日志生成实例执行快照，供外部轮询任务实时查看。 */
  const reportProgress = (status: ChannelUpgradeInstanceResult['status']) => {
    onProgress?.(createChannelUpgradeInstanceSnapshot(instanceName, currentPort, status, logs));
  };
  let currentPort: number | null = null;
  const port = await getInstancePortByName(instanceName);
  if (port == null) {
    throw new AppError(404, 'INSTANCE_NOT_FOUND', `实例不存在或非管理实例: ${instanceName}`, {
      instanceName,
      instanceResults: [
        {
          instanceName,
          port: null,
          status: 'error',
          steps: [createChannelUpgradeStepLog('resolve_instance_port', '定位实例端口', 'error', `实例不存在或非管理实例: ${instanceName}`)]
        }
      ]
    });
  }
  currentPort = port;
  logs.push(createChannelUpgradeStepLog('resolve_instance_port', '定位实例端口', 'success', `已定位实例端口: ${port}`));
  // 每次关键步骤完成后都上报一次进度，供任务轮询接口返回最新控制台内容。
  reportProgress('running');
  const paths = buildChannelUpgradePaths(instanceName, port);
  // 调用宿主机缓存清理步骤，删除实例目录下残留的 .npm 缓存。
  cleanupInstanceHostNpmCache(paths, logs);
  // 宿主机缓存清理完成后同步进度，让控制台可看到当前步骤。
  reportProgress('running');
  // 调用容器缓存清理步骤，删除 /home/node/.npm 中的缓存内容。
  await cleanupInstanceContainerNpmCache(instanceName, port, logs);
  // 容器缓存清理完成后立即上报成功结果。
  reportProgress('success');
  return createChannelUpgradeInstanceSnapshot(instanceName, port, 'success', logs);
}

function isManagedLabels(labels?: Record<string, string>): boolean {
  return (
    labels?.app === APP_CONFIG.managedLabels.app && labels?.service === APP_CONFIG.managedLabels.service
  );
}

function normalizeEnvVars(
  raw?: Array<{ name?: string; value?: string }>
): Array<{ name: string; value: string }> {
  if (!Array.isArray(raw)) return [];
  const result: Array<{ name: string; value: string }> = [];
  for (const item of raw) {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || name.includes('=')) continue;
    const value = typeof item.value === 'string' ? item.value : '';
    result.push({ name, value });
  }
  return result;
}

const RANDOM_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function generateRandomCode(): string {
  let s = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    s += RANDOM_CODE_CHARS[bytes[i]! % RANDOM_CODE_CHARS.length];
  }
  return s;
}

function generateUniqueRandomCode(): string {
  let code: string;
  do {
    code = generateRandomCode();
  } while (hasRandomCode(code));
  return code;
}

function parseInspect(stdout: string): DockerInspectResult | null {
  const parsed = JSON.parse(stdout) as DockerInspectResult[];
  return parsed[0] || null;
}

function normalizeTimestamp(value?: string): string | null {
  if (!value || value.startsWith('0001-01-01')) {
    return null;
  }
  return value;
}

function formatDuration(startedAt: string | null): string {
  if (!startedAt) {
    return '-';
  }

  const start = new Date(startedAt);
  if (Number.isNaN(start.getTime())) {
    return '-';
  }

  let diff = Math.floor((Date.now() - start.getTime()) / 1000);
  if (diff < 0) {
    diff = 0;
  }

  const days = Math.floor(diff / 86400);
  diff %= 86400;
  const hours = Math.floor(diff / 3600);
  diff %= 3600;
  const minutes = Math.floor(diff / 60);
  const seconds = diff % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);

  return parts.join(' ');
}

/** 解析 `docker ps --format '{{json .}}'` 的结果，避免列表页逐个 inspect 容器。 */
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

/** 解析 `docker ps` 的 Labels 字符串为对象，保持前端详情展示结构一致。 */
function parsePsLabels(raw?: string): Record<string, string> {
  if (!raw) {
    return {};
  }
  const labels: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) continue;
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

/** 解析 `docker ps` 的 Ports 文本，提取 gateway 与 relay 的宿主机端口。 */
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
    } else if (containerPort === APP_CONFIG.relayPort) {
      ports.relayPort = hostPort;
    }
  }
  return ports;
}

/** 将 `docker ps` 的 state 文本标准化为前端使用的实例状态。 */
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

/** 从 `docker ps` 的状态文本中提取运行时长，避免为列表页额外 inspect。 */
function formatPsUptime(row: DockerPsResultRow): string {
  if (normalizePsState(row.State) !== 'running') {
    return '-';
  }
  if (row.Status && /^Up\s+/i.test(row.Status)) {
    return row.Status.replace(/^Up\s+/i, '').split(' (')[0].trim();
  }
  return row.RunningFor?.trim() || '-';
}

/** 将 `docker ps` 的创建时间转为标准 ISO，确保前端时间格式稳定。 */
function normalizePsCreatedAt(raw?: string): string {
  if (!raw) {
    return new Date().toISOString();
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function mapInspectToInstance(
  inspect: DockerInspectResult,
  createdAtOverride?: string,
  owner?: string,
  randomCode?: string
): ManagedInstance {
  const name = inspect.Name?.replace(/^\//, '') || 'unknown';
  const portKey = `${APP_CONFIG.containerPort}/tcp`;
  const relayKey = `${APP_CONFIG.relayPort}/tcp`;
  const hostPort = inspect.NetworkSettings?.Ports?.[portKey]?.[0]?.HostPort;
  const parsedPort = hostPort ? Number(hostPort) : null;
  const relayHostPort = inspect.NetworkSettings?.Ports?.[relayKey]?.[0]?.HostPort;
  const parsedRelayPort = relayHostPort ? Number(relayHostPort) : null;
  const startedAt = normalizeTimestamp(inspect.State?.StartedAt);
  const createdAt = createdAtOverride || inspect.Created || new Date().toISOString();

  return {
    name,
    containerId: inspect.Id?.slice(0, 12) || '',
    image: inspect.Config?.Image || APP_CONFIG.imageName,
    status: inspect.State?.Status || 'unknown',
    port: parsedPort,
    relayPort: parsedRelayPort,
    accessUrl: parsedPort ? `http://${getServerIp()}:${parsedPort}` : null,
    createdAt,
    startedAt,
    uptime: formatDuration(startedAt),
    labels: inspect.Config?.Labels || {},
    ...(owner !== undefined && owner !== '' ? { owner } : {}),
    ...(randomCode !== undefined && randomCode !== '' ? { random_code: randomCode } : {})
  };
}

/** 用单次 `docker ps` 批量获取受管容器摘要，降低列表与统计接口的 Docker 开销。 */
async function getManagedContainerRows(): Promise<ManagedDockerSnapshotRow[]> {
  // 复用共享 Docker 快照缓存，避免列表与统计接口重复执行 `docker ps`。
  const snapshot = await getDockerPsSnapshot();
  return snapshot.managedRows;
}

async function inspectContainer(name: string): Promise<DockerInspectResult | null> {
  const inspectResult = await docker(['inspect', name], { allowNonZeroExit: true });
  if (inspectResult.code !== 0 || !inspectResult.stdout) {
    return null;
  }

  return parseInspect(inspectResult.stdout);
}

async function getContainerByName(name: string): Promise<{ exists: boolean; managed: boolean; inspect: DockerInspectResult | null }> {
  const inspect = await inspectContainer(name);
  if (!inspect) {
    return { exists: false, managed: false, inspect: null };
  }

  return {
    exists: true,
    managed: isManagedLabels(inspect.Config?.Labels),
    inspect
  };
}

export async function checkDockerAvailable(): Promise<boolean> {
  const result = await docker(['info'], { allowNonZeroExit: true });
  return result.code === 0;
}

export async function checkImageExists(imageName = APP_CONFIG.imageName): Promise<boolean> {
  const result = await docker(['image', 'inspect', imageName], { allowNonZeroExit: true });
  return result.code === 0;
}

export async function getDockerTotalContainerCount(): Promise<number> {
  return getPersistedDockerSnapshotState().totalContainers;
}

/** 获取受管实例数量，供系统统计与健康检查复用，避免拉取全部实例详情。 */
export async function getManagedContainerCount(): Promise<number> {
  return getPersistedDockerSnapshotState().managedContainers;
}

export async function listManagedInstances(): Promise<ManagedInstance[]> {
  const startedAt = Date.now();
  // 实例列表直接读取数据库快照，避免页面刷新时同步阻塞在 Docker 命令上。
  const instances = getManagedInstancesFromSnapshot();
  console.info(`[docker.listManagedInstances] fromSnapshot elapsedMs=${Date.now() - startedAt} instances=${instances.length}`);
  return instances;
}

export async function createManagedInstance(
  rawName: string,
  options?: {
    wecomBotId?: string;
    wecomSecret?: string;
    image?: string;
    envVars?: Array<{ name: string; value: string }>;
    startPort?: number;
    owner?: string;
  }
): Promise<ManagedInstance> {
  const normalizedName = normalizeInstanceName(rawName);
  const validationError = validateInstanceName(normalizedName);
  if (validationError) {
    throw new AppError(400, 'INVALID_INSTANCE_NAME', validationError);
  }

  const startPort = options?.startPort;
  if (startPort !== undefined) {
    const num = Number(startPort);
    if (!Number.isInteger(num) || num < 1 || num > 65534) {
      throw new AppError(400, 'INVALID_START_PORT', '起始端口须为 1～65534 的整数');
    }
  }

  const imageName = (
    options?.image?.trim() || APP_CONFIG.imageName
  ).trim();
  if (!imageName) {
    throw new AppError(400, 'INVALID_IMAGE', '镜像名不能为空');
  }

  const envVars = normalizeEnvVars(options?.envVars);

  return withCreateLock(async () => {
    const existing = await getContainerByName(normalizedName);
    if (existing.exists) {
      throw new AppError(409, 'INSTANCE_NAME_CONFLICT', `容器名称已存在: ${normalizedName}`);
    }

    const usedPorts = new Set<number>();
    // 直接复用元数据端口集合，避免创建前再走一次全量实例列表扫描。
    const metadataPorts = listInstanceMetadataPorts();
    for (const port of metadataPorts) {
      if (port > 0) {
        usedPorts.add(port);
        usedPorts.add(port + 1);
      }
    }
    const portSearchStart = startPort !== undefined ? startPort : APP_CONFIG.startingPort;
    // 从上次成功分配后的游标继续扫描，避免每次创建都从起始端口重扫。
    const savedNextPort = getCreateInstanceNextPort();
    const preferredStart =
      savedNextPort !== null && savedNextPort >= portSearchStart && savedNextPort <= 65534
        ? savedNextPort
        : portSearchStart;
    // 从当前端口游标开始持续向后扫描，避免每次创建都回到起始端口重扫。
    const gatewayPort = await findNextAvailablePortPair(preferredStart, usedPorts);
    const relayHostPort = gatewayPort + 1;

    const instanceDir = path.join(APP_CONFIG.instanceRoot, String(gatewayPort));
    const configDir = path.join(instanceDir, '.openclaw');
    const workspaceDir = path.join(configDir, 'workspace');
    const skillsDir = path.join(configDir, 'skills');
    const browserDownloadDir = path.join(configDir, 'browser_download');
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.mkdirSync(browserDownloadDir, { recursive: true });

    const randomCode = generateUniqueRandomCode();

    const token = crypto.randomBytes(32).toString('hex');

    const chownResult = await docker(
      [
        'run',
        '--rm',
        '--user',
        'root',
        '-v',
        `${configDir}:/home/node/.openclaw`,
        '-v',
        `${workspaceDir}:/home/node/.openclaw/workspace`,
        imageName,
        'sh',
        '-c',
        'chown -R node:node /home/node/.openclaw'
      ],
      { allowNonZeroExit: true }
    );
    if (chownResult.code !== 0) {
      throw new AppError(500, 'CHOWN_FAILED', '实例目录权限设置失败，容器内 node 用户无法写入配置', {
        stderr: chownResult.stderr,
        stdout: chownResult.stdout
      });
    }

    const templateDir = path.join(APP_CONFIG.instanceRoot, '_template');
    const templateExtensions = path.join(templateDir, 'extensions');
    const templateJsonPath = path.join(templateDir, 'openclaw.json');
    let usedTemplateConfig = false;

    if (fs.existsSync(templateExtensions)) {
      fs.cpSync(templateExtensions, path.join(configDir, 'extensions'), { recursive: true });
    }

    if (fs.existsSync(templateJsonPath)) {
      const serverIp = getServerIp();
      const cfg = JSON.parse(fs.readFileSync(templateJsonPath, 'utf8')) as Record<string, unknown>;
      if (!cfg.gateway) cfg.gateway = {};
      const gw = cfg.gateway as Record<string, unknown>;
      if (!gw.auth) gw.auth = {};
      (gw.auth as Record<string, unknown>).token = token;
      if (!gw.controlUi) gw.controlUi = {};
      (gw.controlUi as Record<string, unknown>).allowedOrigins = [
        `http://localhost:${gatewayPort}`,
        `http://127.0.0.1:${gatewayPort}`,
        `http://${serverIp}:${gatewayPort}`
      ];
      if (options?.wecomBotId !== undefined || options?.wecomSecret !== undefined) {
        if (!cfg.channels) cfg.channels = {};
        const ch = cfg.channels as Record<string, unknown>;
        if (!ch.wecom) ch.wecom = {};
        const wecom = ch.wecom as Record<string, unknown>;
        if (options.wecomBotId !== undefined) wecom.botId = options.wecomBotId;
        if (options.wecomSecret !== undefined) wecom.secret = options.wecomSecret;
      }
      fs.writeFileSync(path.join(configDir, 'openclaw.json'), JSON.stringify(cfg, null, 2));
      usedTemplateConfig = true;
    }

    if (!usedTemplateConfig) {
      const serverIp = getServerIp();
      const allowedOriginsJson = JSON.stringify([`http://${serverIp}:${gatewayPort}`]);
      const configSetResult = await docker(
        [
          'run',
          '--rm',
          '-v',
          `${configDir}:/home/node/.openclaw`,
          '-v',
          `${workspaceDir}:/home/node/.openclaw/workspace`,
          '-e',
          `OPENCLAW_GATEWAY_TOKEN=${token}`,
          '-e',
          'HOME=/home/node',
          imageName,
          'node',
          'openclaw.mjs',
          'config',
          'set',
          'gateway.controlUi.allowedOrigins',
          allowedOriginsJson,
          '--strict-json'
        ],
        { allowNonZeroExit: true }
      );
      if (configSetResult.code !== 0) {
        const fallbackResult = await docker(
          [
            'run',
            '--rm',
            '-v',
            `${configDir}:/home/node/.openclaw`,
            '-v',
            `${workspaceDir}:/home/node/.openclaw/workspace`,
            '-e',
            `OPENCLAW_GATEWAY_TOKEN=${token}`,
            '-e',
            'HOME=/home/node',
            imageName,
            'node',
            'openclaw.mjs',
            'config',
            'set',
            'gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback',
            'true'
          ],
          { allowNonZeroExit: true }
        );
      if (fallbackResult.code !== 0) {
        throw new AppError(500, 'CONFIG_INIT_FAILED', '写入 Control UI 允许来源失败，无法支持远程访问', {
          stderr: configSetResult.stderr,
          stdout: configSetResult.stdout
        });
      }
    }
    }

    const runResult = await docker(
      [
        'run',
        '-d',
        '--name',
        normalizedName,
        '--restart',
        'unless-stopped',
        '--label',
        `app=${APP_CONFIG.managedLabels.app}`,
        '--label',
        `service=${APP_CONFIG.managedLabels.service}`,
        '-p',
        `${gatewayPort}:${APP_CONFIG.containerPort}`,
        '-p',
        `${relayHostPort}:${APP_CONFIG.relayPort}`,
        '-v',
        `${configDir}:/home/node/.openclaw`,
        '-v',
        `${workspaceDir}:/home/node/.openclaw/workspace`,
        '-e',
        `OPENCLAW_GATEWAY_TOKEN=${token}`,
        '-e',
        'HOME=/home/node',
        '-e',
        'OPENCLAW_BROWSER_TMP_DIR=/home/node/.openclaw/browser_download',
        '-e',
        'TERM=xterm-256color',
        ...envVars.flatMap((e) => ['-e', `${e.name}=${e.value}`]),
        imageName,
        'node',
        'openclaw.mjs',
        'gateway',
        '--allow-unconfigured',
        '--bind',
        'lan',
        '--port',
        '18789'
      ],
      { allowNonZeroExit: true }
    );

    if (runResult.code !== 0) {
      throw new AppError(500, 'CREATE_INSTANCE_FAILED', '创建实例失败', {
        stderr: runResult.stderr,
        stdout: runResult.stdout
      });
    }

    const inspect = await inspectContainer(normalizedName);
    if (!inspect) {
      throw new AppError(500, 'INSPECT_FAILED', '容器已创建但获取信息失败，请手动检查 Docker 状态');
    }

    await upsertInstanceMetadata({
      name: normalizedName,
      createdAt: inspect.Created || new Date().toISOString(),
      ...(options?.owner?.trim() ? { owner: options.owner.trim() } : {}),
      random_code: randomCode,
      port: gatewayPort
    });
    // 创建成功后主动失效本地 Docker `ps` 缓存，避免仍在使用中的命令读到旧实例集。
    invalidateDockerPsSnapshot();
    // 创建成功后推进端口游标，让下次创建从当前端口对之后继续扫描。
    setCreateInstanceNextPort(relayHostPort + 1);
    const createdInstance = mapInspectToInstance(inspect, undefined, options?.owner?.trim(), randomCode);
    // 创建成功后先补写单条实例快照，再异步触发全量刷新修正总容器数与状态。
    syncManagedInstanceSnapshotAfterCreate(createdInstance);
    return createdInstance;
  });
}

export async function deleteManagedInstance(rawName: string): Promise<void> {
  const normalizedName = normalizeInstanceName(rawName);
  const validationError = validateInstanceName(normalizedName);
  if (validationError) {
    throw new AppError(400, 'INVALID_INSTANCE_NAME', validationError);
  }

  const lookup = await getContainerByName(normalizedName);
  if (!lookup.exists) {
    throw new AppError(404, 'INSTANCE_NOT_FOUND', `容器不存在: ${normalizedName}`);
  }
  if (!lookup.managed) {
    throw new AppError(403, 'INSTANCE_NOT_MANAGED', `容器 ${normalizedName} 不属于 OpenClaw 管理范围`);
  }

  const portKey = `${APP_CONFIG.containerPort}/tcp`;
  const hostPort = lookup.inspect?.NetworkSettings?.Ports?.[portKey]?.[0]?.HostPort;
  const gatewayPort = hostPort ? Number(hostPort) : null;

  const stopResult = await docker(['stop', normalizedName], { allowNonZeroExit: true });
  if (stopResult.code !== 0 && !/is not running/i.test(stopResult.stderr)) {
    throw new AppError(500, 'STOP_INSTANCE_FAILED', `停止容器失败: ${normalizedName}`, {
      stderr: stopResult.stderr,
      stdout: stopResult.stdout
    });
  }

  const rmResult = await docker(['rm', normalizedName], { allowNonZeroExit: true });
  if (rmResult.code !== 0) {
    if (/No such container/i.test(rmResult.stderr)) {
      throw new AppError(404, 'INSTANCE_NOT_FOUND', `容器不存在: ${normalizedName}`);
    }

    throw new AppError(500, 'REMOVE_INSTANCE_FAILED', `删除容器失败: ${normalizedName}`, {
      stderr: rmResult.stderr,
      stdout: rmResult.stdout
    });
  }

  await removeInstanceMetadata(normalizedName);
  // 删除成功后主动失效本地 Docker `ps` 缓存，确保仍依赖该缓存的命令拿到最新视图。
  invalidateDockerPsSnapshot();
  // 删除成功后先移除本地实例快照，再异步触发全量刷新修正总容器数与状态。
  syncManagedInstanceSnapshotAfterDelete(normalizedName);

  if (gatewayPort !== null) {
    softRemoveInstanceDir(gatewayPort);
  }
}

function softRemoveInstanceDir(gatewayPort: number): void {
  const instanceDir = path.join(APP_CONFIG.instanceRoot, String(gatewayPort));
  if (!fs.existsSync(instanceDir) || !fs.statSync(instanceDir).isDirectory()) {
    return;
  }

  const now = new Date();
  const h = now.getHours().toString().padStart(2, '0');
  const m = now.getMinutes().toString().padStart(2, '0');
  const s = now.getSeconds().toString().padStart(2, '0');
  const timeSuffix = `${h}${m}${s}`;
  const removeRoot = path.join(APP_CONFIG.instanceRoot, '_remove');
  const targetName = `${gatewayPort}_${timeSuffix}`;
  const targetPath = path.join(removeRoot, targetName);

  if (!fs.existsSync(removeRoot)) {
    fs.mkdirSync(removeRoot, { recursive: true });
  }

  if (fs.existsSync(targetPath)) {
    const uniqueTarget = `${targetPath}_${Date.now()}`;
    fs.renameSync(instanceDir, uniqueTarget);
    return;
  }

  try {
    fs.renameSync(instanceDir, targetPath);
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? (err as NodeJS.ErrnoException).code : '';
    if (code === 'EXDEV') {
      fs.cpSync(instanceDir, targetPath, { recursive: true });
      fs.rmSync(instanceDir, { recursive: true });
    } else {
      throw err;
    }
  }
}

export async function getManagedInstanceLogs(rawName: string, tail = 100): Promise<string> {
  const normalizedName = normalizeInstanceName(rawName);
  const lookup = await getContainerByName(normalizedName);

  if (!lookup.exists) {
    throw new AppError(404, 'INSTANCE_NOT_FOUND', `容器不存在: ${normalizedName}`);
  }
  if (!lookup.managed) {
    throw new AppError(403, 'INSTANCE_NOT_MANAGED', `容器 ${normalizedName} 不属于 OpenClaw 管理范围`);
  }

  const result = await docker(['logs', '--tail', String(tail), normalizedName], {
    allowNonZeroExit: true
  });

  if (result.code !== 0) {
    throw new AppError(500, 'READ_LOGS_FAILED', `读取日志失败: ${normalizedName}`, {
      stderr: result.stderr,
      stdout: result.stdout
    });
  }

  const content = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  return content || '(暂无日志输出)';
}

/** 根据实例名获取宿主机端口，用于定位实例目录；不存在或非管理实例返回 null */
export async function getInstancePortByName(rawName: string): Promise<number | null> {
  const normalizedName = normalizeInstanceName(rawName);
  const lookup = await getContainerByName(normalizedName);
  if (!lookup.exists || !lookup.managed || !lookup.inspect) {
    return null;
  }
  const portKey = `${APP_CONFIG.containerPort}/tcp`;
  const hostPort = lookup.inspect.NetworkSettings?.Ports?.[portKey]?.[0]?.HostPort;
  return hostPort ? Number(hostPort) : null;
}

/** 按实例分批执行渠道升级；单实例失败进入失败池，其余实例继续按批推进。 */
export async function upgradeInstanceChannels(
  rawNames: string[],
  options: ChannelUpgradeExecutionOptions = {}
): Promise<{ upgradedNames: string[]; total: number; instanceResults: ChannelUpgradeInstanceResult[] }> {
  if (!Array.isArray(rawNames) || rawNames.length === 0) {
    throw new AppError(400, 'INVALID_BODY', '请至少选择一个实例');
  }
  const normalizedNames = rawNames.map((name) => normalizeInstanceName(name));
  const upgradedNames: string[] = [];
  const instanceResults: ChannelUpgradeInstanceResult[] = [];
  let cursor = 0;
  while (cursor < normalizedNames.length) {
    // 每批开始前都重新读取当前任务并发数，保证前端动态修改后下一批立即生效。
    const batchParallelism = normalizeChannelUpgradeBatchParallelism(options.getBatchParallelism?.() ?? 1);
    // 每批开始前都重新读取详细日志开关，保证前端动态修改后下一批立即生效。
    const detailedLoggingEnabled = normalizeChannelUpgradeDetailedLoggingEnabled(options.getDetailedLoggingEnabled?.());
    const batchNames = normalizedNames.slice(cursor, cursor + batchParallelism);
    // 当前批次内按实例并发执行，单实例失败不会打断同批或后续批次。
    const settledResults = await Promise.allSettled(
      batchNames.map((instanceName) => {
        // 把单实例的每一步进度回传给任务管理器，供轮询接口实时返回控制台内容。
        return upgradeSingleInstanceChannel(instanceName, options.onProgress, detailedLoggingEnabled);
      })
    );
    for (let index = 0; index < settledResults.length; index += 1) {
      const settledResult = settledResults[index];
      const instanceName = batchNames[index];
      if (settledResult.status === 'fulfilled') {
        upgradedNames.push(instanceName);
        instanceResults.push(settledResult.value);
        continue;
      }
      // 并发批里失败的实例在这里统一转成可展示的失败快照，再交给前端失败池展示。
      const failedResult = extractChannelUpgradeInstanceResultFromError(instanceName, settledResult.reason, '实例升级异常', '实例升级失败');
      options.onProgress?.(failedResult);
      instanceResults.push(failedResult);
    }
    cursor += batchNames.length;
  }
  return {
    upgradedNames,
    total: normalizedNames.length,
    instanceResults
  };
}

/** 按实例分批删除 npm 缓存；单实例失败进入失败池，其余实例继续按批推进。 */
export async function cleanupInstanceNpmCaches(
  rawNames: string[],
  options: ChannelUpgradeExecutionOptions = {}
): Promise<{ cleanedNames: string[]; total: number; instanceResults: ChannelUpgradeInstanceResult[] }> {
  if (!Array.isArray(rawNames) || rawNames.length === 0) {
    throw new AppError(400, 'INVALID_BODY', '请至少选择一个实例');
  }
  const normalizedNames = rawNames.map((name) => normalizeInstanceName(name));
  const cleanedNames: string[] = [];
  const instanceResults: ChannelUpgradeInstanceResult[] = [];
  let cursor = 0;
  while (cursor < normalizedNames.length) {
    // 每批开始前都重新读取当前任务并发数，保证前端动态修改后下一批立即生效。
    const batchParallelism = normalizeChannelUpgradeBatchParallelism(options.getBatchParallelism?.() ?? 1);
    const batchNames = normalizedNames.slice(cursor, cursor + batchParallelism);
    const settledResults = await Promise.allSettled(
      batchNames.map((instanceName) => {
        // 把单实例的每一步进度回传给任务管理器，供轮询接口实时返回控制台内容。
        return cleanupSingleInstanceNpmCache(instanceName, options.onProgress);
      })
    );
    for (let index = 0; index < settledResults.length; index += 1) {
      const settledResult = settledResults[index];
      const instanceName = batchNames[index];
      if (settledResult.status === 'fulfilled') {
        cleanedNames.push(instanceName);
        instanceResults.push(settledResult.value);
        continue;
      }
      // 并发批里失败的实例在这里统一转成可展示的失败快照，再交给前端失败池展示。
      const failedResult = extractChannelUpgradeInstanceResultFromError(instanceName, settledResult.reason, '实例清理 npm 缓存异常', '实例清理 npm 缓存失败');
      options.onProgress?.(failedResult);
      instanceResults.push(failedResult);
    }
    cursor += batchNames.length;
  }
  return {
    cleanedNames,
    total: normalizedNames.length,
    instanceResults
  };
}
