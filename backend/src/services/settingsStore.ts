import { getDb } from './db';
import { APP_CONFIG } from '../config';

export interface PlatformSettings {
  defaultImage: string;
}

const DEFAULT_IMAGE_KEY = 'defaultImage';
const CREATE_INSTANCE_NEXT_PORT_KEY = 'createInstanceNextPort';

function getDefaultSettings(): PlatformSettings {
  return {
    defaultImage: APP_CONFIG.imageName
  };
}

export function getSettings(): Promise<PlatformSettings> {
  const database = getDb();
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get(DEFAULT_IMAGE_KEY) as { value: string } | undefined;
  const defaultImage =
    typeof row?.value === 'string' && row.value.trim()
      ? row.value.trim()
      : getDefaultSettings().defaultImage;
  return Promise.resolve({ defaultImage });
}

export function updateSettings(partial: Partial<PlatformSettings>): Promise<PlatformSettings> {
  const database = getDb();
  if (typeof partial.defaultImage === 'string' && partial.defaultImage.trim()) {
    database
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(DEFAULT_IMAGE_KEY, partial.defaultImage.trim());
  }
  return getSettings();
}

/** 读取实例创建端口游标，避免每次都从起始端口重新扫描。 */
export function getCreateInstanceNextPort(): number | null {
  const database = getDb();
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get(CREATE_INSTANCE_NEXT_PORT_KEY) as { value: string } | undefined;
  if (!row) {
    return null;
  }
  const value = Number(row.value);
  return Number.isInteger(value) ? value : null;
}

/** 持久化实例创建端口游标，供下一次创建时优先续扫。 */
export function setCreateInstanceNextPort(port: number): void {
  const database = getDb();
  database
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(CREATE_INSTANCE_NEXT_PORT_KEY, String(port));
}
