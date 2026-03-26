import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { queueDockerSnapshotRefresh } from '../services/dockerSnapshotService';
import { getSystemHealth, getSystemResources } from '../services/systemService';
import { sendSuccess } from '../utils/response';

const router = Router();

router.get(
  '/resources',
  asyncHandler(async (_req, res) => {
    const startedAt = Date.now();
    const resources = await getSystemResources();
    console.info(
      `[route.system.resources] done elapsedMs=${Date.now() - startedAt} totalContainers=${resources.docker.totalContainers} managedContainers=${resources.docker.managedContainers}`
    );
    sendSuccess(res, resources);
  })
);

router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const startedAt = Date.now();
    const health = await getSystemHealth();
    console.info(
      `[route.system.health] done elapsedMs=${Date.now() - startedAt} canCreate=${health.canCreate} reasons=${health.reasons.length}`
    );
    sendSuccess(res, health);
  })
);

router.post(
  '/docker-refresh',
  asyncHandler(async (_req, res) => {
    const startedAt = Date.now();
    // 手动刷新只负责投递后台任务，避免 HTTP 请求同步阻塞在 Docker 操作上。
    const snapshotState = await queueDockerSnapshotRefresh('manual');
    console.info(
      `[route.system.docker-refresh] queued elapsedMs=${Date.now() - startedAt} status=${snapshotState.refreshStatus} totalContainers=${snapshotState.totalContainers} managedContainers=${snapshotState.managedContainers}`
    );
    sendSuccess(res, snapshotState, 'Docker 快照刷新任务已提交', 202);
  })
);

export default router;
