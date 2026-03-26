import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { listSkills } from '../services/skillsService';
import { sendSuccess } from '../utils/response';

const router = Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const skills = listSkills();
    sendSuccess(res, skills);
  })
);

export default router;
