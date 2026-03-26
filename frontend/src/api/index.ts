import axios from 'axios'

// Re-export types
export type { ManagedInstance, PaginatedResult, SystemResources, ChannelUpgradeJob, ApiResponse, CreateInstanceForm } from '@/types'

const api = axios.create({
  baseURL: '/api'
})

// Request interceptor - add auth token
api.interceptors.request.use(config => {
  const token = localStorage.getItem('openclaw_manager_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Response interceptor - handle 401
api.interceptors.response.use(
  response => response,
  error => {
    if (error.response?.status === 401) {
      localStorage.removeItem('openclaw_manager_token')
      window.location.href = '/login'
    }
    return Promise.reject(error)
  }
)

export default api

// API functions
export async function login(username: string, password: string) {
  const { data } = await api.post('/auth/login', { username, password })
  return data
}

export async function logout() {
  const { data } = await api.post('/auth/logout')
  return data
}

export async function getInstances(params: {
  page?: number
  page_size?: number
  search?: string
  owner?: string
  owner_duplicate_only?: boolean
  status?: string
}) {
  const { data } = await api.get('/instances/', { params })
  return data
}

export async function createInstance(body: {
  name: string
  image?: string
  start_port?: number
  owner?: string
  note?: string
  wecom_bot_id?: string
  wecom_secret?: string
  env_vars?: Array<{ name: string; value: string }>
}) {
  const { data } = await api.post('/instances/', body)
  return data
}

export async function deleteInstance(name: string) {
  const { data } = await api.delete(`/instances/${name}`)
  return data
}

export async function getInstanceLogs(name: string, lines?: number) {
  const { data } = await api.get(`/instances/${name}/logs`, { params: { lines } })
  return data
}

export async function getSystemResources() {
  const { data } = await api.get('/system/resources')
  return data
}

export async function getSystemHealth() {
  const { data } = await api.get('/system/health')
  return data
}

export async function triggerDockerSnapshotRefresh() {
  const { data } = await api.post('/system/docker-refresh')
  return data
}

export async function getActiveChannelUpgradeJob() {
  const { data } = await api.get('/instances/channel-upgrade/active')
  return data
}

export async function createChannelUpgradeJob(body: {
  instance_names: string[]
  batch_parallelism?: number
  detailed_logging_enabled?: boolean
  operation: 'upgrade' | 'cleanup_npm_cache'
}) {
  const { data } = await api.post('/instances/channel-upgrade', body)
  return data
}

export async function getChannelUpgradeJob(jobId: string) {
  const { data } = await api.get(`/instances/channel-upgrade/${jobId}`)
  return data
}
