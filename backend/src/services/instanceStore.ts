import path from 'node:path';
import { getDb } from './db';
import { APP_CONFIG } from '../config';
import { InstanceMetadata } from '../types';

export async function initInstanceStore(): Promise<void> {
  // Tables created in initDb(); no-op here for API compatibility
}

export function getInstanceMetadataMap(): Promise<Record<string, InstanceMetadata>> {
  const database = getDb();
  const rows = database.prepare('SELECT name, created_at AS createdAt, note, owner, random_code, port FROM instance_metadata').all() as Array<{
    name: string;
    createdAt: string;
    note: string | null;
    owner: string | null;
    random_code: string | null;
    port: number | null;
  }>;
  const map: Record<string, InstanceMetadata> = {};
  for (const row of rows) {
    map[row.name] = {
      name: row.name,
      createdAt: row.createdAt,
      ...(row.note != null ? { note: row.note } : {}),
      ...(row.owner != null ? { owner: row.owner } : {}),
      ...(row.random_code != null ? { random_code: row.random_code } : {}),
      ...(row.port != null ? { port: row.port } : {})
    };
  }
  return Promise.resolve(map);
}

/** 读取元数据里已记录的实例宿主机端口，供创建实例时快速构建占用端口集合。 */
export function listInstanceMetadataPorts(): number[] {
  const database = getDb();
  const rows = database.prepare('SELECT port FROM instance_metadata WHERE port IS NOT NULL').all() as Array<{ port: number | null }>;
  return rows
    .map((row) => row.port)
    .filter((port): port is number => port !== null && Number.isInteger(port) && port > 0 && port < 65535);
}

export function upsertInstanceMetadata(metadata: InstanceMetadata): Promise<void> {
  const database = getDb();
  database
    .prepare(
      `INSERT INTO instance_metadata (name, created_at, note, owner, random_code, port) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET created_at = excluded.created_at, note = excluded.note, owner = excluded.owner,
         random_code = excluded.random_code, port = excluded.port`
    )
    .run(
      metadata.name,
      metadata.createdAt,
      metadata.note ?? null,
      metadata.owner ?? null,
      metadata.random_code ?? null,
      metadata.port ?? null
    );
  return Promise.resolve();
}

export function getBasePathByRandomCode(randomCode: string): string | null {
  const database = getDb();
  const row = database.prepare('SELECT port FROM instance_metadata WHERE random_code = ?').get(randomCode) as { port: number | null } | undefined;
  if (!row || row.port == null) {
    return null;
  }
  return path.join(APP_CONFIG.instanceRoot, String(row.port), '.openclaw');
}

export function hasRandomCode(randomCode: string): boolean {
  const database = getDb();
  const row = database.prepare('SELECT 1 FROM instance_metadata WHERE random_code = ?').get(randomCode);
  return Boolean(row);
}

export function removeInstanceMetadata(name: string): Promise<void> {
  const database = getDb();
  database.prepare('DELETE FROM instance_metadata WHERE name = ?').run(name);
  return Promise.resolve();
}
