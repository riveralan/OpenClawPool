import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { APP_CONFIG } from '../config';

let db: Database.Database | null = null;

const INSTANCE_METADATA_SQL = `
CREATE TABLE IF NOT EXISTS instance_metadata (
  name TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  note TEXT,
  owner TEXT,
  random_code TEXT UNIQUE,
  port INTEGER
)`;

const SETTINGS_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
)`;

const MANAGED_INSTANCE_SNAPSHOTS_SQL = `
CREATE TABLE IF NOT EXISTS managed_instance_snapshots (
  name TEXT PRIMARY KEY,
  container_id TEXT NOT NULL,
  image TEXT NOT NULL,
  status TEXT NOT NULL,
  port INTEGER,
  relay_port INTEGER,
  access_url TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  uptime TEXT NOT NULL,
  labels_json TEXT NOT NULL,
  owner TEXT,
  random_code TEXT,
  snapshot_at TEXT NOT NULL
)`;

const DOCKER_SNAPSHOT_STATE_SQL = `
CREATE TABLE IF NOT EXISTS docker_snapshot_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total_containers INTEGER NOT NULL DEFAULT 0,
  managed_containers INTEGER NOT NULL DEFAULT 0,
  refresh_status TEXT NOT NULL DEFAULT 'idle',
  refreshed_at TEXT,
  refresh_started_at TEXT,
  refresh_finished_at TEXT,
  refresh_error_message TEXT,
  refresh_trigger TEXT
)`;

function ensureDbDir(): void {
  const dir = path.dirname(APP_CONFIG.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getDb(): Database.Database {
  if (!db) {
    ensureDbDir();
    db = new Database(APP_CONFIG.dbPath);
    db.pragma('journal_mode = WAL');
  }
  return db;
}

export function initDb(): void {
  const database = getDb();
  database.exec(INSTANCE_METADATA_SQL);
  database.exec(SETTINGS_SQL);
  database.exec(MANAGED_INSTANCE_SNAPSHOTS_SQL);
  database.exec(DOCKER_SNAPSHOT_STATE_SQL);
  migrateInstanceMetadataColumns(database);
  migrateManagedInstanceSnapshotColumns(database);
  migrateFromJsonIfNeeded(database);
  ensureDockerSnapshotStateRow(database);
}

function migrateFromJsonIfNeeded(database: Database.Database): void {
  const dataDir = path.dirname(APP_CONFIG.dbPath);
  const instancesPath = path.join(dataDir, 'instances.json');
  const settingsPath = path.join(dataDir, 'settings.json');

  const hasInstances = database.prepare('SELECT 1 FROM instance_metadata LIMIT 1').get();
  if (!hasInstances && fs.existsSync(instancesPath)) {
    try {
      const raw = fs.readFileSync(instancesPath, 'utf-8');
      const parsed = JSON.parse(raw) as { instances?: Record<string, { name: string; createdAt: string; note?: string; owner?: string }> };
      const instances = parsed.instances || {};
      const insert = database.prepare(
        'INSERT OR REPLACE INTO instance_metadata (name, created_at, note, owner) VALUES (?, ?, ?, ?)'
      );
      for (const meta of Object.values(instances)) {
        if (meta?.name && meta?.createdAt) {
          insert.run(meta.name, meta.createdAt, meta.note ?? null, meta.owner ?? null);
        }
      }
    } catch {
      // ignore migration failure
    }
  }

  const hasSettings = database.prepare('SELECT 1 FROM settings LIMIT 1').get();
  if (!hasSettings && fs.existsSync(settingsPath)) {
    try {
      const raw = fs.readFileSync(settingsPath, 'utf-8');
      const parsed = JSON.parse(raw) as { defaultImage?: string };
      if (typeof parsed.defaultImage === 'string' && parsed.defaultImage.trim()) {
        database.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('defaultImage', parsed.defaultImage.trim());
      }
    } catch {
      // ignore
    }
  }
}

function migrateInstanceMetadataColumns(database: Database.Database): void {
  const cols = database.prepare('PRAGMA table_info(instance_metadata)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('random_code')) {
    try {
      database.exec('ALTER TABLE instance_metadata ADD COLUMN random_code TEXT');
    } catch (err) {
      if (err && typeof err === 'object' && 'message' in err && String((err as Error).message).includes('duplicate')) {
        // column already exists in edge cases
      } else {
        throw err;
      }
    }
  }
  if (!names.has('port')) {
    try {
      database.exec('ALTER TABLE instance_metadata ADD COLUMN port INTEGER');
    } catch (err) {
      if (err && typeof err === 'object' && 'message' in err && String((err as Error).message).includes('duplicate')) {
        // column already exists
      } else {
        throw err;
      }
    }
  }
}

function migrateManagedInstanceSnapshotColumns(database: Database.Database): void {
  const cols = database.prepare('PRAGMA table_info(managed_instance_snapshots)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('owner')) {
    database.exec('ALTER TABLE managed_instance_snapshots ADD COLUMN owner TEXT');
  }
  if (!names.has('random_code')) {
    database.exec('ALTER TABLE managed_instance_snapshots ADD COLUMN random_code TEXT');
  }
  if (!names.has('snapshot_at')) {
    database.exec("ALTER TABLE managed_instance_snapshots ADD COLUMN snapshot_at TEXT NOT NULL DEFAULT ''");
  }
}

function ensureDockerSnapshotStateRow(database: Database.Database): void {
  database
    .prepare(
      `INSERT INTO docker_snapshot_state (
         id,
         total_containers,
         managed_containers,
         refresh_status,
         refreshed_at,
         refresh_started_at,
         refresh_finished_at,
         refresh_error_message,
         refresh_trigger
       ) VALUES (1, 0, 0, 'idle', NULL, NULL, NULL, NULL, NULL)
       ON CONFLICT(id) DO NOTHING`
    )
    .run();
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
