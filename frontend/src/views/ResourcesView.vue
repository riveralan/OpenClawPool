<template>
  <div class="resources-view">
    <el-row :gutter="16">
      <el-col :span="6">
        <el-card class="resource-card">
          <template #header>
            <div class="card-header">
              <el-icon size="20"><Cpu /></el-icon>
              <span>CPU 使用率</span>
            </div>
          </template>
          <div class="metric-value">{{ resources?.cpu?.usage_percent?.toFixed(1) || 0 }}%</div>
          <el-progress :percentage="resources?.cpu?.usage_percent || 0" :stroke-width="8" />
        </el-card>
      </el-col>

      <el-col :span="6">
        <el-card class="resource-card">
          <template #header>
            <div class="card-header">
              <el-icon size="20"><Monitor /></el-icon>
              <span>内存使用</span>
            </div>
          </template>
          <div class="metric-value">{{ formatBytes(resources?.memory?.used_bytes || 0) }}</div>
          <div class="metric-sub">{{ formatBytes(resources?.memory?.total_bytes || 0) }} 总计</div>
          <el-progress :percentage="resources?.memory?.usage_percent || 0" :stroke-width="8" />
        </el-card>
      </el-col>

      <el-col :span="6">
        <el-card class="resource-card">
          <template #header>
            <div class="card-header">
              <el-icon size="20"><Folder /></el-icon>
              <span>磁盘使用</span>
            </div>
          </template>
          <div class="metric-value">{{ formatBytes(resources?.disk?.used_bytes || 0) }}</div>
          <div class="metric-sub">{{ formatBytes(resources?.disk?.total_bytes || 0) }} 总计</div>
          <el-progress :percentage="resources?.disk?.usage_percent || 0" :stroke-width="8" />
        </el-card>
      </el-col>

      <el-col :span="6">
        <el-card class="resource-card">
          <template #header>
            <div class="card-header">
              <el-icon size="20"><Box /></el-icon>
              <span>Docker 容器</span>
            </div>
          </template>
          <div class="metric-value">{{ resources?.docker?.managed_containers || 0 }}</div>
          <div class="metric-sub">托管容器 / {{ resources?.docker?.total_containers || 0 }} 总计</div>
        </el-card>
      </el-col>
    </el-row>

    <el-card class="warnings-card" v-if="resources?.warnings?.length">
      <template #header>
        <div class="card-header">
          <el-icon size="20" color="#f59e0b"><Warning /></el-icon>
          <span>警告</span>
        </div>
      </template>
      <el-alert
        v-for="(warning, idx) in resources?.warnings"
        :key="idx"
        :title="warning"
        type="warning"
        show-icon
        :closable="false"
      />
    </el-card>

    <el-card class="snapshot-card">
      <template #header>
        <div class="card-header">
          <span>Docker 快照状态</span>
          <el-button size="small" @click="refreshSnapshot">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
        </div>
      </template>
      <el-descriptions :column="2" border>
        <el-descriptions-item label="状态">
          <el-tag :type="getSnapshotStatusType(resources?.docker?.snapshot_status)">
            {{ resources?.docker?.snapshot_status || 'idle' }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="触发源">
          {{ resources?.docker?.snapshot_trigger || '-' }}
        </el-descriptions-item>
        <el-descriptions-item label="上次刷新">
          {{ resources?.docker?.snapshot_refreshed_at || '-' }}
        </el-descriptions-item>
        <el-descriptions-item label="错误信息" v-if="resources?.docker?.snapshot_error_message">
          {{ resources?.docker?.snapshot_error_message }}
        </el-descriptions-item>
      </el-descriptions>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import { Cpu, Monitor, Folder, Box, Warning, Refresh } from '@element-plus/icons-vue'
import { getSystemResources, triggerDockerSnapshotRefresh } from '@/api'
import type { SystemResources } from '@/types'

const resources = ref<SystemResources | null>(null)
let refreshInterval: number | null = null

async function fetchResources() {
  try {
    const result = await getSystemResources()
    if (result.success && result.data) {
      resources.value = result.data
    }
  } catch {
    ElMessage.error('获取资源信息失败')
  }
}

async function refreshSnapshot() {
  try {
    await triggerDockerSnapshotRefresh()
    ElMessage.success('快照刷新已触发')
    setTimeout(fetchResources, 500)
  } catch {
    ElMessage.error('刷新失败')
  }
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

function getSnapshotStatusType(status: string | undefined): string {
  switch (status) {
    case 'success': return 'success'
    case 'running': return 'warning'
    case 'error': return 'danger'
    default: return 'info'
  }
}

onMounted(() => {
  fetchResources()
  refreshInterval = window.setInterval(fetchResources, 30000)
})

onUnmounted(() => {
  if (refreshInterval) {
    clearInterval(refreshInterval)
  }
})
</script>

<style scoped>
.resources-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.resource-card {
  background: #1e293b;
  border: 1px solid #334155;
}

.card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #f8fafc;
}

.metric-value {
  font-size: 28px;
  font-weight: 600;
  color: #f8fafc;
  margin-bottom: 8px;
}

.metric-sub {
  font-size: 12px;
  color: #94a3b8;
  margin-bottom: 8px;
}

.warnings-card,
.snapshot-card {
  background: #1e293b;
  border: 1px solid #334155;
}
</style>
