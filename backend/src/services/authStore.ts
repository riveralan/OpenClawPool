import crypto from 'node:crypto';
import { APP_CONFIG } from '../config';

const tokens = new Set<string>();

function isBypassPath(path: string): boolean {
  const normalized = path.split('?')[0];
  return APP_CONFIG.auth.bypassPaths.some(
    (prefix) => normalized === prefix || normalized.startsWith(prefix + '/')
  );
}

export function isPathBypass(req: { originalUrl: string }): boolean {
  return isBypassPath(req.originalUrl);
}

export function validateCredentials(username: string, password: string): boolean {
  return (
    username === APP_CONFIG.auth.adminUser && password === APP_CONFIG.auth.adminPassword
  );
}

export function issueToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  tokens.add(token);
  return token;
}

export function validateToken(token: string): boolean {
  return typeof token === 'string' && token.length > 0 && tokens.has(token);
}

export function revokeToken(token: string): void {
  tokens.delete(token);
}
