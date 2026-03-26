<template>
  <div class="instances-view">
    <el-card class="toolbar-card">
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="searchQuery"
            placeholder="搜索实例名称"
            :prefix-icon="Search"
            clearable
            style="width: 200px"
            @change="fetchInstances"
          />

          <el-select v-model="statusFilter" placeholder="状态筛选" clearable style="width: 120px; margin-left: 12px" @change="fetchInstances">
            <el-option label="运行中" value="running" />
            <el-option label="已停止" value="exited" />
            <el-option label="全部" value="" />
          </el-select>

          <el-input
            v-model="ownerFilter"
            placeholder="归属筛选"
            :prefix-icon="User"
            clearable
            style="width: 150px; margin-left: 12px"
            @change="fetchInstances"
          />
        </div>

        <div class="toolbar-right">
          <el-button type="primary" @click="showCreateDialog = true">
            <el-icon><Plus /></el-icon>
            创建实例
          </el-button>

          <el-button @click="fetchInstances">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card class="table-card">
      <el-table :data="instances" stripe v-loading="loading" class="instances-table">
        <el-table-column prop="name" label="名称" min-width="150" />
        <el-table-column prop="status" label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="getStatusType(row.status)" effect="dark">
              {{ getStatusText(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="image" label="镜像" min-width="150" show-overflow-tooltip />
        <el-table-column prop="port" label="端口" width="80" />
        <el-table-column prop="owner" label="归属" width="100" />
        <el-table-column prop="uptime" label="运行时间" width="120" />
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="viewLogs(row)">日志</el-button>
            <el-button size="small" type="danger" @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination">
        <el-pagination
          v-model:current-page="currentPage"
          :page-size="pageSize"
          :total="total"
          layout="prev, pager, next, total"
          @current-change="fetchInstances"
        />
      </div>
    </el-card>

    <!-- Create Dialog -->
    <el-dialog v-model="showCreateDialog" title="创建实例" width="500px">
      <el-form :model="createForm" label-position="top">
        <el-form-item label="实例名称" required>
          <el-input v-model="createForm.name" placeholder="小写字母、数字、中划线" />
        </el-form-item>

        <el-form-item label="镜像">
          <el-input v-model="createForm.image" placeholder="默认: openclaw:local" />
        </el-form-item>

        <el-form-item label="归属">
          <el-input v-model="createForm.owner" placeholder="可选" />
        </el-form-item>

        <el-form-item label="备注">
          <el-input v-model="createForm.note" type="textarea" />
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="showCreateDialog = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="handleCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- Logs Dialog -->
    <el-dialog v-model="showLogsDialog" title="容器日志" width="800px">
      <el-input
        v-model="logsContent"
        type="textarea"
        readonly
        :rows="20"
        class="logs-textarea"
      />
      <template #footer>
        <el-button @click="showLogsDialog = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Search, Plus, Refresh, User } from '@element-plus/icons-vue'
import { getInstances, createInstance, deleteInstance, getInstanceLogs } from '@/api'
import type { ManagedInstance } from '@/types'

const instances = ref<ManagedInstance[]>([])
const loading = ref(false)
const creating = ref(false)
const total = ref(0)
const currentPage = ref(1)
const pageSize = ref(20)
const searchQuery = ref('')
const statusFilter = ref('')
const ownerFilter = ref('')

const showCreateDialog = ref(false)
const showLogsDialog = ref(false)
const logsContent = ref('')

const createForm = reactive({
  name: '',
  image: '',
  owner: '',
  note: ''
})

async function fetchInstances() {
  loading.value = true
  try {
    const result = await getInstances({
      page: currentPage.value,
      page_size: pageSize.value,
      search: searchQuery.value || undefined,
      owner: ownerFilter.value || undefined,
      status: statusFilter.value || undefined
    })

    if (result.success && result.data) {
      instances.value = result.data.items
      total.value = result.data.total
    }
  } catch (e) {
    ElMessage.error('获取实例列表失败')
  } finally {
    loading.value = false
  }
}

async function handleCreate() {
  if (!createForm.name) {
    ElMessage.warning('请输入实例名称')
    return
  }

  creating.value = true
  try {
    const result = await createInstance({
      name: createForm.name,
      image: createForm.image || undefined,
      owner: createForm.owner || undefined,
      note: createForm.note || undefined
    })

    if (result.success) {
      ElMessage.success('实例创建成功')
      showCreateDialog.value = false
      Object.assign(createForm, { name: '', image: '', owner: '', note: '' })
      fetchInstances()
    } else {
      ElMessage.error(result.error?.message || '创建失败')
    }
  } catch (e) {
    ElMessage.error('创建失败')
  } finally {
    creating.value = false
  }
}

async function handleDelete(row: ManagedInstance) {
  try {
    await ElMessageBox.confirm(`确定要删除实例 ${row.name} 吗?`, '警告', {
      type: 'warning'
    })

    const result = await deleteInstance(row.name)
    if (result.success) {
      ElMessage.success('删除成功')
      fetchInstances()
    } else {
      ElMessage.error(result.error?.message || '删除失败')
    }
  } catch {
    // User cancelled
  }
}

async function viewLogs(row: ManagedInstance) {
  try {
    const result = await getInstanceLogs(row.name)
    if (result.success && result.data) {
      logsContent.value = result.data.logs || '无日志'
    } else {
      logsContent.value = '获取日志失败'
    }
    showLogsDialog.value = true
  } catch {
    ElMessage.error('获取日志失败')
  }
}

function getStatusType(status: string): string {
  switch (status) {
    case 'running': return 'success'
    case 'exited': return 'info'
    case 'dead': return 'danger'
    default: return 'warning'
  }
}

function getStatusText(status: string): string {
  switch (status) {
    case 'running': return '运行中'
    case 'exited': return '已停止'
    case 'dead': return '已崩溃'
    default: return status
  }
}

onMounted(() => {
  fetchInstances()
})
</script>

<style scoped>
.instances-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.toolbar-left {
  display: flex;
  align-items: center;
}

.toolbar-right {
  display: flex;
  gap: 8px;
}

.table-card {
  flex: 1;
}

.instances-table {
  --el-table-bg-color: #1e293b;
  --el-table-tr-bg-color: #1e293b;
  --el-table-header-bg-color: #0f172a;
  --el-table-text-color: #f8fafc;
  --el-table-border-color: #334155;
}

.pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.logs-textarea {
  font-family: monospace;
  font-size: 12px;
}
</style>
