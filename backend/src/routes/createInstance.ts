import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { AppError } from '../utils/errors';

const router = Router();

router.post(
  '/',
  asyncHandler(async (req, res) => {
    throw new AppError(403, 'CREATE_INSTANCE_API_DISABLED', '由于资源受限，虾塘已关闭，如确实需要使用龙虾，可联系林泳江');
  })
);

export default router;
