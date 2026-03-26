import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { asyncHandler } from '../middleware/asyncHandler';
import {
  createManagedInstance,
  deleteManagedInstance,
  getManagedInstanceLogs,
  getInstancePortByName,
  listManagedInstances
} from '../services/dockerService';
import {
  createChannelUpgradeJob,
  getActiveChannelUpgradeJob,
  getChannelUpgradeJob,
  startChannelUpgradeJob,
  updateChannelUpgradeJobBatchParallelism,
  updateChannelUpgradeJobDetailedLoggingEnabled
} from '../services/channelUpgradeJobService';
import { copySkillsToInstance } from '../services/skillsService';
import { InstanceStatus, PaginatedResult, ManagedInstance } from '../types';
import { AppError } from '../utils/errors';
import { sendSuccess } from '../utils/response';
import { APP_CONFIG } from '../config';
import { normalizeInstanceName } from '../utils/validators';

const router = Router();
const INSTANCE_LIST_PAGE_SIZE_MAX = 5000;
const INSTANCE_STATUS_FILTERS = new Set<InstanceStatus>([
  'created',
  'running',
  'restarting',
  'removing',
  'paused',
  'exited',
  'dead',
  'unknown'
]);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const startedAt = Date.now();
    const pageRaw = typeof req.query.page === 'string' ? Number(req.query.page) : 1;
    const pageSizeRaw = typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : 20;
    if (!Number.isInteger(pageRaw) || pageRaw < 1) {
      throw new AppError(400, 'INVALID_PAGE', 'page 须为大于等于 1 的整数');
    }
    if (!Number.isInteger(pageSizeRaw) || pageSizeRaw < 1 || pageSizeRaw > INSTANCE_LIST_PAGE_SIZE_MAX) {
      throw new AppError(400, 'INVALID_PAGE_SIZE', `pageSize 须为 1～${INSTANCE_LIST_PAGE_SIZE_MAX} 的整数`);
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const owner = typeof req.query.owner === 'string' ? req.query.owner.trim().toLowerCase() : '';
    const ownerDuplicateOnly =
      req.query.ownerDuplicateOnly === 'true' || req.query.ownerDuplicateOnly === '1';
    const statusRaw = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (statusRaw && !INSTANCE_STATUS_FILTERS.has(statusRaw as InstanceStatus)) {
      throw new AppError(400, 'INVALID_STATUS', `不支持的状态筛选值: ${statusRaw}`);
    }

    const instances = await listManagedInstances();
    const ownerCountMap = new Map<string, number>();
    for (const instance of instances) {
      const normalizedOwner = (instance.owner || '').trim().toLowerCase();
      if (!normalizedOwner) {
        continue;
      }
      ownerCountMap.set(normalizedOwner, (ownerCountMap.get(normalizedOwner) || 0) + 1);
    }
    const filteredInstances = instances.filter((instance) => {
      const matchesStatus = !statusRaw || instance.status === statusRaw;
      const matchesSearch = !search || instance.name.toLowerCase().includes(search);
      const matchesOwner = !owner || (instance.owner || '').toLowerCase().includes(owner);
      const normalizedOwner = (instance.owner || '').trim().toLowerCase();
      const matchesOwnerDuplicateOnly = !ownerDuplicateOnly || (ownerCountMap.get(normalizedOwner) || 0) > 1;
      return matchesStatus && matchesSearch && matchesOwner && matchesOwnerDuplicateOnly;
    });
    const startIndex = (pageRaw - 1) * pageSizeRaw;
    const data: PaginatedResult<ManagedInstance> = {
      items: filteredInstances.slice(startIndex, startIndex + pageSizeRaw),
      total: filteredInstances.length,
      page: pageRaw,
      pageSize: pageSizeRaw
    };
    console.info(
      `[route.instances.list] done elapsedMs=${Date.now() - startedAt} page=${pageRaw} pageSize=${pageSizeRaw} search="${search}" owner="${owner}" ownerDuplicateOnly=${ownerDuplicateOnly} status="${statusRaw || 'all'}" total=${data.total} items=${data.items.length}`
    );
    sendSuccess(res, data);
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const name = req.body?.name;
    if (typeof name !== 'string') {
      throw new AppError(400, 'INVALID_BODY', '请求体必须包含字符串类型的 name 字段');
    }
    const wecomBotId = typeof req.body?.wecomBotId === 'string' ? req.body.wecomBotId : undefined;
    const wecomSecret = typeof req.body?.wecomSecret === 'string' ? req.body.wecomSecret : undefined;
    const image = typeof req.body?.image === 'string' ? req.body.image.trim() : undefined;
    const envVarsRaw = Array.isArray(req.body?.envVars)
      ? (req.body.envVars as Array<{ name?: string; value?: string }>)
      : undefined;
    const envVars = envVarsRaw
      ? envVarsRaw
          .filter((e) => typeof e?.name === 'string' && (e.name as string).trim() !== '')
          .map((e) => ({
            name: (e.name as string).trim(),
            value: typeof e?.value === 'string' ? e.value : ''
          }))
      : undefined;
    const startPort =
      typeof req.body?.startPort === 'number'
        ? req.body.startPort
        : typeof req.body?.startPort === 'string' && req.body.startPort.trim() !== ''
          ? Number(req.body.startPort.trim())
          : undefined;
    const owner = typeof req.body?.owner === 'string' ? req.body.owner.trim() : undefined;

    const instance = await createManagedInstance(name, {
      wecomBotId,
      wecomSecret,
      image,
      envVars,
      startPort,
      owner
    });
    sendSuccess(res, instance, '实例创建成功', 201);
  })
);

router.delete(
  '/:name',
  asyncHandler(async (req, res) => {
    await deleteManagedInstance(req.params.name);
    sendSuccess(
      res,
      {
        name: req.params.name.toLowerCase()
      },
      `实例已删除: ${req.params.name.toLowerCase()}`
    );
  })
);

router.get(
  '/:name/logs',
  asyncHandler(async (req, res) => {
    const logs = await getManagedInstanceLogs(req.params.name, 100);
    sendSuccess(res, {
      name: req.params.name.toLowerCase(),
      logs
    });
  })
);

router.get(
  '/:name/openclaw-config',
  asyncHandler(async (req, res) => {
    const normalizedName = normalizeInstanceName(req.params.name);
    const port = await getInstancePortByName(normalizedName);
    if (port == null) {
      throw new AppError(404, 'INSTANCE_NOT_FOUND', `实例不存在或非管理实例: ${normalizedName}`);
    }
    const configPath = path.join(APP_CONFIG.instanceRoot, String(port), '.openclaw', 'openclaw.json');
    if (!fs.existsSync(configPath) || !fs.statSync(configPath).isFile()) {
      throw new AppError(404, 'CONFIG_NOT_FOUND', `未找到 openclaw.json: ${configPath}`);
    }
    const raw = fs.readFileSync(configPath, 'utf-8');
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new AppError(500, 'CONFIG_INVALID', 'openclaw.json 不是合法 JSON');
    }
    sendSuccess(res, data);
  })
);

router.post(
  '/:name/skills',
  asyncHandler(async (req, res) => {
    let skills: Array<{ name: string; replacements?: Record<string, string> }>;
    if (Array.isArray(req.body?.skills)) {
      skills = (req.body.skills as Array<{ name?: string; replacements?: Record<string, string> }>)
        .filter((s) => typeof s?.name === 'string' && s.name.trim())
        .map((s) => ({
          name: (s.name as string).trim(),
          replacements: s.replacements && typeof s.replacements === 'object' ? s.replacements : undefined
        }));
    } else if (Array.isArray(req.body?.skillNames)) {
      skills = (req.body.skillNames as string[])
        .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
        .map((name) => ({ name: name.trim() }));
    } else {
      skills = [];
    }
    if (skills.length === 0) {
      throw new AppError(400, 'INVALID_BODY', '请提供 skills 或 skillNames 非空数组');
    }
    await copySkillsToInstance(req.params.name, skills);
    sendSuccess(res, { name: req.params.name.toLowerCase(), skills }, '技能已复制到实例', 200);
  })
);

router.post(
  '/channel-upgrade',
  asyncHandler(async (req, res) => {
    const instanceNames = Array.isArray(req.body?.instanceNames)
      ? (req.body.instanceNames as unknown[]).filter((name): name is string => typeof name === 'string' && name.trim() !== '')
      : [];
    const batchParallelism = req.body?.batchParallelism;
    const detailedLoggingEnabled = req.body?.detailedLoggingEnabled;
    const operation = req.body?.operation;
    if (instanceNames.length === 0) {
      throw new AppError(400, 'INVALID_BODY', '请提供 instanceNames 非空数组');
    }
    // 先创建任务快照，前端拿到 jobId 后即可开始轮询。
    const job = createChannelUpgradeJob(instanceNames, batchParallelism, detailedLoggingEnabled, operation);
    // 再异步启动后台升级流程，避免当前 HTTP 请求被长时间占用。
    startChannelUpgradeJob(job.jobId, instanceNames);
    sendSuccess(res, job, '渠道升级任务已创建', 202);
  })
);

router.patch(
  '/channel-upgrade/:jobId/parallelism',
  asyncHandler(async (req, res) => {
    // 运行中动态调整并发数时，只更新任务快照，让下一批按新配置执行。
    const job = updateChannelUpgradeJobBatchParallelism(req.params.jobId, req.body?.batchParallelism);
    sendSuccess(res, job, '渠道升级并发数已更新', 200);
  })
);

router.patch(
  '/channel-upgrade/:jobId/detailed-logging',
  asyncHandler(async (req, res) => {
    // 运行中动态调整详细日志时，只更新任务快照，让下一批决定是否输出诊断日志。
    const job = updateChannelUpgradeJobDetailedLoggingEnabled(req.params.jobId, req.body?.detailedLoggingEnabled);
    sendSuccess(res, job, '渠道升级详细日志开关已更新', 200);
  })
);

router.get(
  '/channel-upgrade/active',
  asyncHandler(async (_req, res) => {
    // 读取当前仍在排队或执行中的任务，供前端恢复轮询与禁用重复执行按钮。
    const activeJob = getActiveChannelUpgradeJob();
    sendSuccess(res, activeJob, '当前活动渠道升级任务', 200);
  })
);

router.get(
  '/channel-upgrade/:jobId',
  asyncHandler(async (req, res) => {
    // 读取内存中的任务快照，供前端控制台按轮询刷新执行进度。
    const job = getChannelUpgradeJob(req.params.jobId);
    sendSuccess(res, job, '渠道升级任务状态', 200);
  })
);

export default router;
