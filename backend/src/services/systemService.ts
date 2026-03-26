import os from 'node:os';
import { APP_CONFIG } from '../config';
import { SystemHealth, SystemResources } from '../types';
import { runCommand } from '../utils/command';
import { getPersistedDockerSnapshotState } from './dockerSnapshotService';

const SYSTEM_RESOURCES_CACHE_TTL_MS = 5000;
const SYSTEM_HEALTH_CACHE_TTL_MS = 5000;

let systemResourcesCache: {
  value: SystemResources | null;
  expiresAt: number;
  promise: Promise<SystemResources> | null;
} = {
  value: null,
  expiresAt: 0,
  promise: null
};

let systemHealthCache: {
  value: SystemHealth | null;
  expiresAt: number;
  promise: Promise<SystemHealth> | null;
} = {
  value: null,
  expiresAt: 0,
  promise: null
};

/** 主动失效系统资源缓存，确保创建/删除实例后容器统计立即刷新。 */
export function invalidateSystemResourcesCache(): void {
  systemResourcesCache = {
    value: null,
    expiresAt: 0,
    promise: null
  };
}

function readCpuTimes() {
  return os.cpus().map((cpu) => cpu.times);
}

async function getCpuUsagePercent(sampleMs = 200): Promise<number> {
  const start = readCpuTimes();
  await new Promise((resolve) => setTimeout(resolve, sampleMs));
  const end = readCpuTimes();

  let idleDiff = 0;
  let totalDiff = 0;

  for (let i = 0; i < start.length; i += 1) {
    const s = start[i];
    const e = end[i];

    const startIdle = s.idle;
    const endIdle = e.idle;

    const startTotal = s.user + s.nice + s.sys + s.idle + s.irq;
    const endTotal = e.user + e.nice + e.sys + e.idle + e.irq;

    idleDiff += endIdle - startIdle;
    totalDiff += endTotal - startTotal;
  }

  if (totalDiff <= 0) {
    return 0;
  }

  const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
  return Number(usage.toFixed(2));
}

async function getDiskResources(): Promise<{ totalBytes: number; usedBytes: number; freeBytes: number; usagePercent: number; mountPoint: string }> {
  const result = await runCommand('df', ['-kP', '/']);
  const lines = result.stdout.split('\n').filter(Boolean);
  if (lines.length < 2) {
    throw new Error('无法解析磁盘信息');
  }

  const fields = lines[1].trim().split(/\s+/);
  const totalKb = Number(fields[1]);
  const usedKb = Number(fields[2]);
  const freeKb = Number(fields[3]);
  const usagePercent = Number((fields[4] || '0%').replace('%', ''));
  const mountPoint = fields[5] || '/';

  return {
    totalBytes: totalKb * 1024,
    usedBytes: usedKb * 1024,
    freeBytes: freeKb * 1024,
    usagePercent,
    mountPoint
  };
}

function getMemoryResources() {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = totalBytes - freeBytes;
  const usagePercent = Number(((usedBytes / totalBytes) * 100).toFixed(2));

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    usagePercent
  };
}

export async function getSystemResources(): Promise<SystemResources> {
  const now = Date.now();
  const latestDockerSnapshotState = getPersistedDockerSnapshotState();
  const cacheMatchesDockerSnapshot =
    systemResourcesCache.value?.docker.snapshotStatus === latestDockerSnapshotState.refreshStatus &&
    systemResourcesCache.value?.docker.snapshotRefreshedAt === latestDockerSnapshotState.refreshedAt &&
    systemResourcesCache.value?.docker.snapshotStartedAt === latestDockerSnapshotState.refreshStartedAt &&
    systemResourcesCache.value?.docker.snapshotFinishedAt === latestDockerSnapshotState.refreshFinishedAt &&
    systemResourcesCache.value?.docker.snapshotErrorMessage === latestDockerSnapshotState.refreshErrorMessage &&
    systemResourcesCache.value?.docker.snapshotTrigger === latestDockerSnapshotState.refreshTrigger;
  if (systemResourcesCache.value && systemResourcesCache.expiresAt > now && cacheMatchesDockerSnapshot) {
    return systemResourcesCache.value;
  }
  if (systemResourcesCache.promise) {
    return systemResourcesCache.promise;
  }

  const loadPromise = (async () => {
  const startedAt = Date.now();
  const [cpuUsage, memory, disk] = await Promise.all([
    getCpuUsagePercent(),
    Promise.resolve(getMemoryResources()),
    getDiskResources()
  ]);
  console.info(
    `[system.resources] base-metrics elapsedMs=${Date.now() - startedAt} cpu=${cpuUsage} memory=${memory.usagePercent} disk=${disk.usagePercent}`
  );

  const warnings: string[] = [];
  const dockerSnapshotState = latestDockerSnapshotState;
  console.info(
    `[system.resources] docker-snapshot status=${dockerSnapshotState.refreshStatus} totalContainers=${dockerSnapshotState.totalContainers} managedContainers=${dockerSnapshotState.managedContainers}`
  );

  if (memory.usagePercent >= APP_CONFIG.thresholds.memoryPercent) {
    warnings.push(`内存使用率过高 (${memory.usagePercent}%)`);
  }
  if (disk.usagePercent >= APP_CONFIG.thresholds.diskPercent) {
    warnings.push(`磁盘使用率过高 (${disk.usagePercent}%)`);
  }

  const response = {
    cpu: {
      usagePercent: cpuUsage
    },
    memory,
    disk,
    docker: {
      totalContainers: dockerSnapshotState.totalContainers,
      managedContainers: dockerSnapshotState.managedContainers,
      snapshotStatus: dockerSnapshotState.refreshStatus,
      snapshotRefreshedAt: dockerSnapshotState.refreshedAt,
      snapshotStartedAt: dockerSnapshotState.refreshStartedAt,
      snapshotFinishedAt: dockerSnapshotState.refreshFinishedAt,
      snapshotErrorMessage: dockerSnapshotState.refreshErrorMessage,
      snapshotTrigger: dockerSnapshotState.refreshTrigger
    },
    warnings
  };

  if (!dockerSnapshotState.refreshedAt && dockerSnapshotState.refreshStatus !== 'running') {
    warnings.push('Docker 快照尚未生成，请点击强制刷新或等待后台定时任务完成');
  }
  if (dockerSnapshotState.refreshStatus === 'running') {
    warnings.push('Docker 快照正在后台刷新中，列表与容器数量会在刷新完成后自动更新');
  }
  if (dockerSnapshotState.refreshStatus === 'error' && dockerSnapshotState.refreshErrorMessage) {
    warnings.push(`Docker 快照刷新失败：${dockerSnapshotState.refreshErrorMessage}`);
  }

  systemResourcesCache = {
    value: response,
    expiresAt: Date.now() + SYSTEM_RESOURCES_CACHE_TTL_MS,
    promise: null
  };
  return response;
  })();

  systemResourcesCache.promise = loadPromise;
  return loadPromise.finally(() => {
    systemResourcesCache.promise = null;
  });
}

export async function getSystemHealth(): Promise<SystemHealth> {
  const now = Date.now();
  if (systemHealthCache.value && systemHealthCache.expiresAt > now) {
    return systemHealthCache.value;
  }
  if (systemHealthCache.promise) {
    return systemHealthCache.promise;
  }

  const loadPromise = (async () => {
  const startedAt = Date.now();
  const [memory, disk] = await Promise.all([
    Promise.resolve(getMemoryResources()),
    getDiskResources()
  ]);

  const reasons: string[] = [];
  if (memory.usagePercent >= APP_CONFIG.thresholds.memoryPercent) {
    reasons.push(`内存使用率超过阈值 ${APP_CONFIG.thresholds.memoryPercent}%`);
  }
  if (disk.usagePercent >= APP_CONFIG.thresholds.diskPercent) {
    reasons.push(`磁盘使用率超过阈值 ${APP_CONFIG.thresholds.diskPercent}%`);
  }

  const response: SystemHealth = {
    canCreate: reasons.length === 0,
    reasons,
    dockerAvailable: true,
    imageAvailable: true,
    resources: {
      cpu: { usagePercent: 0 },
      memory,
      disk,
      docker: {
        totalContainers: 0,
        managedContainers: 0,
        snapshotStatus: 'idle',
        snapshotRefreshedAt: null,
        snapshotStartedAt: null,
        snapshotFinishedAt: null,
        snapshotErrorMessage: null,
        snapshotTrigger: null
      },
      warnings: [...reasons]
    }
  };
  console.info(`[system.health] done elapsedMs=${Date.now() - startedAt} canCreate=${response.canCreate} reasons=${reasons.length}`);
  systemHealthCache = {
    value: response,
    expiresAt: Date.now() + SYSTEM_HEALTH_CACHE_TTL_MS,
    promise: null
  };
  return response;
  })();

  systemHealthCache.promise = loadPromise;
  return loadPromise.finally(() => {
    systemHealthCache.promise = null;
  });
}
