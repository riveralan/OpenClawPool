import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { validateCredentials, issueToken, revokeToken } from '../services/authStore';
import { sendSuccess, sendError } from '../utils/response';

const router = Router();

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      sendError(res, 400, 'BAD_REQUEST', '请提供 username 和 password');
      return;
    }

    if (!validateCredentials(username, password)) {
      sendError(res, 401, 'UNAUTHORIZED', '用户名或密码错误');
      return;
    }

    const token = issueToken();
    sendSuccess(res, { token, user: username }, '登录成功');
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const authHeader = req.headers.authorization;
    const token =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    if (token) {
      revokeToken(token);
    }
    sendSuccess(res, null, '已退出');
  })
);

export default router;
