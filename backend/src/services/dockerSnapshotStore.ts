import { getDb } from './db';
import { DockerSnapshotRefreshStatus, DockerSnapshotRefreshTrigger, DockerSnapshotState, ManagedInstance } from '../types';

interface ManagedInstanceSnapshotRow {
  name: string;
  container_id: string;
  image: string;
  status: ManagedInstance['status'];
  port: number | null;
  relay_port: number | null;
  access_url: string | null;
  created_at: string;
  started_at: string | null;
  uptime: string;
  labels_json: string;
  owner: string | null;
  random_code: string | null;
  snapshot_at: string;
}

function mapSnapshotRowToManagedInstance(row: ManagedInstanceSnapshotRow): ManagedInstance {
  return {
    name: row.name,
    containerId: row.container_id,
    image: row.image,
    status: row.status,
    port: row.port,
    relayPort: row.relay_port,
    accessUrl: row.access_url,
    createdAt: row.created_at,
    startedAt: row.started_at,
    uptime: row.uptime,
    labels: parseSnapshotLabels(row.labels_json),
    ...(row.owner ? { owner: row.owner } : {}),
    ...(row.random_code ? { random_code: row.random_code } : {})
  };
}

function parseSnapshotLabels(raw: string): Record<string, string> {
  if (!raw) {
    return {};
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, typeof value === 'string' ? value : String(value ?? '')])
  );
}

/** 读取当前持久化的 Docker 快照状态，供资源接口与强制刷新接口复用。 */
export function getDockerSnapshotState(): DockerSnapshotState {
  const database = getDb();
  const row = database.prepare(
    `SELECT
       total_containers,
       managed_containers,
       refresh_status,
       refreshed_at,
       refresh_started_at,
       refresh_finished_at,
       refresh_error_message,
       refresh_trigger
     FROM docker_snapshot_state
     WHERE id = 1`
  ).get() as
    | {
        total_containers: number;
        managed_containers: number;
        refresh_status: DockerSnapshotRefreshStatus;
        refreshed_at: string | null;
        refresh_started_at: string | null;
        refresh_finished_at: string | null;
        refresh_error_message: string | null;
        refresh_trigger: DockerSnapshotRefreshTrigger | null;
      }
    | undefined;

  return {
    totalContainers: row?.total_containers ?? 0,
    managedContainers: row?.managed_containers ?? 0,
    refreshStatus: row?.refresh_status ?? 'idle',
    refreshedAt: row?.refreshed_at ?? null,
    refreshStartedAt: row?.refresh_started_at ?? null,
    refreshFinishedAt: row?.refresh_finished_at ?? null,
    refreshErrorMessage: row?.refresh_error_message ?? null,
    refreshTrigger: row?.refresh_trigger ?? null
  };
}

/** 读取最近一次落库的实例快照，供实例列表接口直接分页和筛选。 */
export function listManagedInstanceSnapshots(): ManagedInstance[] {
  const database = getDb();
  const rows = database.prepare(
    `SELECT
       name,
       container_id,
       image,
       status,
       port,
       relay_port,
       access_url,
       created_at,
       started_at,
       uptime,
       labels_json,
       owner,
       random_code,
       snapshot_at
     FROM managed_instance_snapshots
     ORDER BY created_at DESC`
  ).all() as ManagedInstanceSnapshotRow[];
  return rows.map(mapSnapshotRowToManagedInstance);
}

/** 刷新开始时写入运行态，供前端展示“后台正在更新 Docker 快照”。 */
export function markDockerSnapshotRefreshRunning(trigger: DockerSnapshotRefreshTrigger, startedAt: string): DockerSnapshotState {
  const database = getDb();
  database
    .prepare(
      `UPDATE docker_snapshot_state
       SET refresh_status = ?, refresh_started_at = ?, refresh_finished_at = NULL, refresh_error_message = NULL, refresh_trigger = ?
       WHERE id = 1`
    )
    .run('running', startedAt, trigger);
  return getDockerSnapshotState();
}

/** 刷新成功后整批替换实例快照与数量统计，保证列表和资源页读到同一版数据。 */
export function replaceDockerSnapshot(instances: ManagedInstance[], totalContainers: number, trigger: DockerSnapshotRefreshTrigger, refreshedAt: string): DockerSnapshotState {
  const database = getDb();
  const replaceSnapshot = database.prepare(
    `INSERT INTO managed_instance_snapshots (
       name,
       container_id,
       image,
       status,
       port,
       relay_port,
       access_url,
       created_at,
       started_at,
       uptime,
       labels_json,
       owner,
       random_code,
       snapshot_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET
       container_id = excluded.container_id,
       image = excluded.image,
       status = excluded.status,
       port = excluded.port,
       relay_port = excluded.relay_port,
       access_url = excluded.access_url,
       created_at = excluded.created_at,
       started_at = excluded.started_at,
       uptime = excluded.uptime,
       labels_json = excluded.labels_json,
       owner = excluded.owner,
       random_code = excluded.random_code,
       snapshot_at = excluded.snapshot_at`
  );
  const clearSnapshots = database.prepare('DELETE FROM managed_instance_snapshots');
  const updateState = database.prepare(
    `UPDATE docker_snapshot_state
     SET total_containers = ?,
         managed_containers = ?,
         refresh_status = ?,
         refreshed_at = ?,
         refresh_started_at = COALESCE(refresh_started_at, ?),
         refresh_finished_at = ?,
         refresh_error_message = NULL,
         refresh_trigger = ?
     WHERE id = 1`
  );

  const transaction = database.transaction(() => {
    clearSnapshots.run();
    for (const instance of instances) {
      replaceSnapshot.run(
        instance.name,
        instance.containerId,
        instance.image,
        instance.status,
        instance.port,
        instance.relayPort,
        instance.accessUrl,
        instance.createdAt,
        instance.startedAt,
        instance.uptime,
        JSON.stringify(instance.labels || {}),
        instance.owner ?? null,
        instance.random_code ?? null,
        refreshedAt
      );
    }
    updateState.run(totalContainers, instances.length, 'success', refreshedAt, refreshedAt, refreshedAt, trigger);
  });

  transaction();
  return getDockerSnapshotState();
}

/** 刷新失败时保留旧快照，只更新失败状态与错误信息。 */
export function markDockerSnapshotRefreshFailed(trigger: DockerSnapshotRefreshTrigger, finishedAt: string, errorMessage: string): DockerSnapshotState {
  const database = getDb();
  database
    .prepare(
      `UPDATE docker_snapshot_state
       SET refresh_status = ?, refresh_finished_at = ?, refresh_error_message = ?, refresh_trigger = ?
       WHERE id = 1`
    )
    .run('error', finishedAt, errorMessage, trigger);
  return getDockerSnapshotState();
}

/** 创建实例后立即补写单条快照，减少前端在下一次定时刷新前看到旧列表的时间。 */
export function upsertManagedInstanceSnapshot(instance: ManagedInstance, snapshotAt: string): void {
  const database = getDb();
  database
    .prepare(
      `INSERT INTO managed_instance_snapshots (
         name,
         container_id,
         image,
         status,
         port,
         relay_port,
         access_url,
         created_at,
         started_at,
         uptime,
         labels_json,
         owner,
         random_code,
         snapshot_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         container_id = excluded.container_id,
         image = excluded.image,
         status = excluded.status,
         port = excluded.port,
         relay_port = excluded.relay_port,
         access_url = excluded.access_url,
         created_at = excluded.created_at,
         started_at = excluded.started_at,
         uptime = excluded.uptime,
         labels_json = excluded.labels_json,
         owner = excluded.owner,
         random_code = excluded.random_code,
         snapshot_at = excluded.snapshot_at`
    )
    .run(
      instance.name,
      instance.containerId,
      instance.image,
      instance.status,
      instance.port,
      instance.relayPort,
      instance.accessUrl,
      instance.createdAt,
      instance.startedAt,
      instance.uptime,
      JSON.stringify(instance.labels || {}),
      instance.owner ?? null,
      instance.random_code ?? null,
      snapshotAt
    );
}

/** 删除实例后立即移除快照并修正受管实例数，减少页面继续显示已删实例的时间。 */
export function removeManagedInstanceSnapshot(name: string): void {
  const database = getDb();
  database.prepare('DELETE FROM managed_instance_snapshots WHERE name = ?').run(name);
}

/** 在已知容器增删时同步修正数量统计，避免资源页短时间停留在旧数量。 */
export function applyDockerSnapshotCountDelta(totalDelta: number, managedDelta: number): DockerSnapshotState {
  const currentState = getDockerSnapshotState();
  const nextTotal = Math.max(0, currentState.totalContainers + totalDelta);
  const nextManaged = Math.max(0, currentState.managedContainers + managedDelta);
  const database = getDb();
  database
    .prepare(
      `UPDATE docker_snapshot_state
       SET total_containers = ?, managed_containers = ?
       WHERE id = 1`
    )
    .run(nextTotal, nextManaged);
  return getDockerSnapshotState();
}
