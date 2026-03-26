export type InstanceStatus =
  | 'created'
  | 'running'
  | 'restarting'
  | 'removing'
  | 'paused'
  | 'exited'
  | 'dead'
  | 'unknown';

export interface ManagedInstance {
  name: string;
  containerId: string;
  image: string;
  status: InstanceStatus;
  port: number | null;
  relayPort: number | null;
  accessUrl: string | null;
  createdAt: string;
  startedAt: string | null;
  uptime: string;
  labels: Record<string, string>;
  owner?: string;
  random_code?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface InstanceMetadata {
  name: string;
  createdAt: string;
  note?: string;
  owner?: string;
  random_code?: string;
  port?: number;
}

export interface CpuResources {
  usagePercent: number;
}

export interface MemoryResources {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usagePercent: number;
}

export interface DiskResources {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usagePercent: number;
  mountPoint: string;
}

export interface DockerResources {
  totalContainers: number;
  managedContainers: number;
  snapshotStatus: DockerSnapshotRefreshStatus;
  snapshotRefreshedAt: string | null;
  snapshotStartedAt: string | null;
  snapshotFinishedAt: string | null;
  snapshotErrorMessage: string | null;
  snapshotTrigger: DockerSnapshotRefreshTrigger | null;
}

export interface SystemResources {
  cpu: CpuResources;
  memory: MemoryResources;
  disk: DiskResources;
  docker: DockerResources;
  warnings: string[];
}

export type DockerSnapshotRefreshStatus = 'idle' | 'running' | 'success' | 'error';

export type DockerSnapshotRefreshTrigger =
  | 'startup'
  | 'scheduled'
  | 'manual'
  | 'instance_create'
  | 'instance_delete';

export interface DockerSnapshotState {
  totalContainers: number;
  managedContainers: number;
  refreshStatus: DockerSnapshotRefreshStatus;
  refreshedAt: string | null;
  refreshStartedAt: string | null;
  refreshFinishedAt: string | null;
  refreshErrorMessage: string | null;
  refreshTrigger: DockerSnapshotRefreshTrigger | null;
}

export interface SystemHealth {
  canCreate: boolean;
  reasons: string[];
  dockerAvailable: boolean;
  imageAvailable: boolean;
  resources: SystemResources;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  message?: string;
}

export interface ApiFailure {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type ChannelUpgradeStepStatus = 'success' | 'error' | 'running';

export interface ChannelUpgradeStepLog {
  step: string;
  label: string;
  status: ChannelUpgradeStepStatus;
  message: string;
  startedAt?: string;
  endedAt?: string;
  stdout?: string;
  stderr?: string;
}

export interface ChannelUpgradeInstanceResult {
  instanceName: string;
  port: number | null;
  status: 'success' | 'error' | 'running';
  steps: ChannelUpgradeStepLog[];
}

export type ChannelUpgradeOperation = 'upgrade' | 'cleanup_npm_cache';

export type ChannelUpgradeJobStatus = 'queued' | 'running' | 'success' | 'error';

export interface ChannelUpgradeJobSnapshot {
  jobId: string;
  operation: ChannelUpgradeOperation;
  status: ChannelUpgradeJobStatus;
  instanceNames: string[];
  instanceResults: ChannelUpgradeInstanceResult[];
  batchParallelism: number;
  detailedLoggingEnabled: boolean;
  failedInstanceNames: string[];
  createdAt: string;
  updatedAt: string;
  errorMessage?: string;
}
