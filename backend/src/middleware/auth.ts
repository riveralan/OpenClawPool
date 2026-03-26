import { Request, Response, NextFunction } from 'express';
import { isPathBypass, validateToken } from '../services/authStore';
import { sendError } from '../utils/response';

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (isPathBypass(req)) {
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  const token =
    typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';

  if (!validateToken(token)) {
    sendError(res, 401, 'UNAUTHORIZED', '未登录或登录已失效');
    return;
  }

  next();
}
