import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { getSettings, updateSettings } from '../services/settingsStore';
import { sendSuccess } from '../utils/response';

const router = Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const settings = await getSettings();
    sendSuccess(res, settings);
  })
);

router.patch(
  '/',
  asyncHandler(async (req, res) => {
    const body = req.body as { defaultImage?: string };
    const settings = await updateSettings({
      defaultImage: typeof body?.defaultImage === 'string' ? body.defaultImage : undefined
    });
    sendSuccess(res, settings, '设置已保存');
  })
);

export default router;
