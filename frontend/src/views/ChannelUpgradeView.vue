<template>
  <div class="channel-upgrade-view">
    <el-card class="controls-card">
      <div class="controls">
        <div class="control-left">
          <el-input-number
            v-model="batchParallelism"
            :min="1"
            :max="50"
            label="并行数"
          />
          <el-checkbox v-model="detailedLogging" style="margin-left: 12px">
            详细日志
          </el-checkbox>
        </div>

        <div class="control-right">
          <el-button @click="fetchJobs">刷新状态</el-button>
          <el-button type="warning" @click="startCleanup" :loading="jobRunning">
            删除 npm 缓存
          </el-button>
          <el-button type="primary" @click="startUpgrade" :loading="jobRunning">
            执行升级
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card class="console-card">
      <template #header>
        <div class="card-header">
          <span>升级控制台</span>
          <span v-if="currentJob" class="job-status">
            状态: {{ currentJob.status }} | 操作: {{ currentJob.operation }}
          </span>
        </div>
      </template>

      <div class="console-output">
        <div v-if="!currentJob" class="console-empty">
          暂无运行中的任务
        </div>

        <div v-else class="console-content">
          <div v-for="(result, name) in currentJob.instance_results" :key="name" class="instance-result">
            <div class="instance-header">
              <el-tag :type="result.status === 'success' ? 'success' : 'danger'">
                {{ name }}
              </el-tag>
              <span class="instance-status">{{ result.status }}</span>
            </div>

            <div class="steps">
              <div v-for="step in result.steps" :key="step.step" class="step">
                <span class="step-num">[{{ step.step }}]</span>
                <span class="step-label">{{ step.label }}</span>
                <el-tag size="small" :type="getStepStatusType(step.status)">
                  {{ step.status }}
                </el-tag>
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import {
  getActiveChannelUpgradeJob,
  getChannelUpgradeJob,
  createChannelUpgradeJob,
  getInstances
} from '@/api'
import type { ChannelUpgradeJob, ManagedInstance } from '@/types'

const currentJob = ref<ChannelUpgradeJob | null>(null)
const batchParallelism = ref(5)
const detailedLogging = ref(false)
const jobRunning = ref(false)
const selectedInstances = ref<ManagedInstance[]>([])

let pollInterval: number | null = null

async function fetchActiveJob() {
  try {
    const result = await getActiveChannelUpgradeJob()
    if (result.success && result.data) {
      currentJob.value = result.data
      if (result.data.status === 'running') {
        // Poll for updates
        startPolling()
      }
    } else {
      currentJob.value = null
    }
  } catch {
    console.error('Failed to fetch active job')
  }
}

async function fetchJobs() {
  await fetchActiveJob()
}

function startPolling() {
  if (pollInterval) return
  pollInterval = window.setInterval(async () => {
    if (!currentJob.value) {
      stopPolling()
      return
    }

    try {
      const result = await getChannelUpgradeJob(currentJob.value.job_id)
      if (result.success && result.data) {
        currentJob.value = result.data
        if (result.data.status !== 'running') {
          stopPolling()
          if (result.data.status === 'success') {
            ElMessage.success('升级任务完成')
          }
        }
      }
    } catch {
      stopPolling()
    }
  }, 1500)
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval)
    pollInterval = null
  }
}

async function fetchSelectableInstances() {
  try {
    const result = await getInstances({ page: 1, page_size: 5000 })
    if (result.success && result.data) {
      selectedInstances.value = result.data.items
    }
  } catch {
    console.error('Failed to fetch instances')
  }
}

async function startUpgrade() {
  if (!selectedInstances.value.length) {
    ElMessage.warning('请选择要升级的实例')
    return
  }

  jobRunning.value = true
  try {
    const result = await createChannelUpgradeJob({
      instance_names: selectedInstances.value.map(i => i.name),
      batch_parallelism: batchParallelism.value,
      detailed_logging_enabled: detailedLogging.value,
      operation: 'upgrade'
    })

    if (result.success && result.data) {
      currentJob.value = {
        ...result.data,
        operation: 'upgrade',
        instance_names: selectedInstances.value.map(i => i.name),
        instance_results: {},
        detailed_logging_enabled: detailedLogging.value,
        created_at: new Date().toISOString()
      } as ChannelUpgradeJob
      startPolling()
    } else {
      ElMessage.error(result.error?.message || '启动失败')
    }
  } catch {
    ElMessage.error('启动升级任务失败')
  } finally {
    jobRunning.value = false
  }
}

async function startCleanup() {
  if (!selectedInstances.value.length) {
    ElMessage.warning('请选择要清理的实例')
    return
  }

  jobRunning.value = true
  try {
    const result = await createChannelUpgradeJob({
      instance_names: selectedInstances.value.map(i => i.name),
      batch_parallelism: batchParallelism.value,
      detailed_logging_enabled: detailedLogging.value,
      operation: 'cleanup_npm_cache'
    })

    if (result.success) {
      ElMessage.info('清理任务已启动')
      fetchActiveJob()
    }
  } catch {
    ElMessage.error('启动清理任务失败')
  } finally {
    jobRunning.value = false
  }
}

function getStepStatusType(status: string): string {
  switch (status) {
    case 'success': return 'success'
    case 'error': return 'danger'
    case 'running': return 'warning'
    default: return 'info'
  }
}

onMounted(() => {
  fetchActiveJob()
  fetchSelectableInstances()
})

onUnmounted(() => {
  stopPolling()
})
</script>

<style scoped>
.channel-upgrade-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.controls {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.control-left,
.control-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.console-card {
  background: #1e293b;
  border: 1px solid #334155;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.job-status {
  font-size: 12px;
  color: #94a3b8;
}

.console-output {
  background: #0f172a;
  border: 1px solid #334155;
  border-radius: 4px;
  padding: 16px;
  min-height: 300px;
  max-height: 500px;
  overflow-y: auto;
  font-family: monospace;
  font-size: 13px;
}

.console-empty {
  color: #64748b;
  text-align: center;
  padding: 40px;
}

.console-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.instance-result {
  background: #1e293b;
  border-radius: 4px;
  padding: 12px;
}

.instance-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.instance-status {
  font-size: 12px;
  color: #94a3b8;
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 16px;
}

.step {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #e2e8f0;
}

.step-num {
  color: #64748b;
  min-width: 40px;
}

.step-label {
  flex: 1;
}
</style>
