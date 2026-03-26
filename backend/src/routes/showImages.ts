import path from 'node:path';
import fs from 'node:fs';
import { Router, Request, Response } from 'express';
import { getBasePathByRandomCode } from '../services/instanceStore';

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico'
]);

const PREFIX_TO_STRIP = '/home/node/.openclaw';

function stripPathPrefix(userPath: string): string {
  let s = userPath.trim();
  if (s === PREFIX_TO_STRIP || s === PREFIX_TO_STRIP + '/') {
    return '';
  }
  if (s.startsWith(PREFIX_TO_STRIP + '/')) {
    return s.slice(PREFIX_TO_STRIP.length + 1);
  }
  if (s.startsWith(PREFIX_TO_STRIP)) {
    return s.slice(PREFIX_TO_STRIP.length).replace(/^\//, '');
  }
  return s.replace(/^\/+/, '');
}

const router = Router();

router.get('/:randomCode', (req: Request, res: Response) => {
  const pathParam = typeof req.query.path === 'string' ? req.query.path : '';
  const randomCode = typeof req.params.randomCode === 'string' ? req.params.randomCode.trim() : '';

  if (!pathParam || !randomCode) {
    res.status(400).json({
      success: false,
      error: { code: 'MISSING_PARAMS', message: 'path 与 random_code 为必填参数' }
    });
    return;
  }

  const basePath = getBasePathByRandomCode(randomCode);
  if (!basePath) {
    res.status(404).end();
    return;
  }

  const attachmentsPath = stripPathPrefix(pathParam);
  if (attachmentsPath.includes('..')) {
    res.status(404).end();
    return;
  }

  const fullPath = path.resolve(basePath, attachmentsPath);
  const resolvedBase = path.resolve(basePath);
  if (!fullPath.startsWith(resolvedBase)) {
    res.status(404).end();
    return;
  }

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.status(404).end();
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    res.status(404).end();
    return;
  }

  res.sendFile(fullPath);
});

export default router;
