// Type definitions matching backend Pydantic models per SPEC.md Section 4

export type InstanceStatus =
  | 'created'
  | 'running'
  | 'restarting'
  | 'removing'
  | 'paused'
  | 'exited'
  | 'dead'
  | 'unknown'

export interface ManagedInstance {
  name: string
  container_id: string
  image: string
  status: InstanceStatus
  port: number | null
  relay_port: number | null
  access_url: string | null
  created_at: string
  started_at: string | null
  uptime: string
  labels: Record<string, string>
  owner: string | null
  random_code: string | null
}

export interface PaginatedResult<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface SystemResources {
  cpu: { usage_percent: number }
  memory: { total_bytes: number; used_bytes: number; free_bytes: number; usage_percent: number }
  disk: { total_bytes: number; used_bytes: number; free_bytes: number; usage_percent: number; mount_point: string }
  docker: {
    total_containers: number
    managed_containers: number
    snapshot_status: string
    snapshot_refreshed_at: string | null
    snapshot_started_at: string | null
    snapshot_finished_at: string | null
    snapshot_error_message: string | null
    snapshot_trigger: string | null
  }
  warnings: string[]
}

export interface ChannelUpgradeJob {
  job_id: string
  operation: 'upgrade' | 'cleanup_npm_cache'
  status: 'queued' | 'running' | 'success' | 'error'
  instance_names: string[]
  instance_results: Record<string, ChannelUpgradeInstanceResult>
  batch_parallelism: number
  detailed_logging_enabled: boolean
  created_at: string
  started_at: string | null
  finished_at: string | null
}

export interface ChannelUpgradeInstanceResult {
  name: string
  status: string
  steps: ChannelUpgradeStepLog[]
  error: string | null
}

export interface ChannelUpgradeStepLog {
  step: number
  label: string
  status: string
  message: string | null
  stdout: string | null
  stderr: string | null
}

export interface Skill {
  name: string
  placeholders: PlaceholderMeta[]
  load_timing: 'select' | 'instance'
}

export interface PlaceholderMeta {
  key: string
  label: string
  required: boolean
  default: string | null
  value_from: string | null
}

export interface ApiResponse<T = any> {
  success: boolean
  data?: T
  message?: string
  error?: {
    code: string
    message: string
    details?: any
  }
}

export interface CreateInstanceForm {
  name: string
  image?: string
  start_port?: number
  owner?: string
  note?: string
  wecom_bot_id?: string
  wecom_secret?: string
  env_vars: Array<{ name: string; value: string }>
}
