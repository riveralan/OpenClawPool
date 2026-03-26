<template>
  <div class="owners-view">
    <el-card class="toolbar-card">
      <div class="toolbar">
        <el-input
          v-model="searchQuery"
          placeholder="搜索归属"
          :prefix-icon="Search"
          clearable
          style="width: 200px"
          @change="fetchOwners"
        />

        <el-checkbox v-model="duplicateOnly" label="只看重复" style="margin-left: 12px" @change="fetchOwners" />
      </div>
    </el-card>

    <el-card class="owners-card">
      <el-table :data="ownerGroups" stripe v-loading="loading">
        <el-table-column prop="owner" label="归属" min-width="150">
          <template #default="{ row }">
            {{ row.owner || '(无归属)' }}
          </template>
        </el-table-column>
        <el-table-column prop="total" label="实例总数" width="100" sortable />
        <el-table-column prop="running" label="运行中" width="100">
          <template #default="{ row }">
            <el-tag type="success" effect="dark">{{ row.running }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="stopped" label="已停止" width="100">
          <template #default="{ row }">
            <el-tag type="info" effect="dark">{{ row.stopped }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="实例列表" min-width="300">
          <template #default="{ row }">
            <el-tag
              v-for="inst in row.instances"
              :key="inst.name"
              :type="inst.status === 'running' ? 'success' : 'info'"
              style="margin-right: 4px; margin-bottom: 4px"
            >
              {{ inst.name }}
            </el-tag>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { Search } from '@element-plus/icons-vue'
import { getInstances } from '@/api'
import type { ManagedInstance } from '@/types'

interface OwnerGroup {
  owner: string | null
  total: number
  running: number
  stopped: number
  instances: ManagedInstance[]
}

const ownerGroups = ref<OwnerGroup[]>([])
const loading = ref(false)
const searchQuery = ref('')
const duplicateOnly = ref(false)

async function fetchOwners() {
  loading.value = true
  try {
    const result = await getInstances({
      page: 1,
      page_size: 5000,
      owner: searchQuery.value || undefined
    })

    if (result.success && result.data) {
      const instances = result.data.items

      // Group by owner
      const groups: Record<string, ManagedInstance[]> = {}
      for (const inst of instances) {
        const key = inst.owner || '__null__'
        if (!groups[key]) groups[key] = []
        groups[key].push(inst)
      }

      const ownerGroupsList: OwnerGroup[] = []
      for (const [owner, insts] of Object.entries(groups)) {
        const running = insts.filter(i => i.status === 'running').length
        const stopped = insts.filter(i => i.status !== 'running').length

        if (duplicateOnly.value && insts.length <= 1) continue

        ownerGroupsList.push({
          owner: owner === '__null__' ? null : owner,
          total: insts.length,
          running,
          stopped,
          instances: insts
        })
      }

      // Sort by total descending
      ownerGroupsList.sort((a, b) => b.total - a.total)
      ownerGroups.value = ownerGroupsList
    }
  } catch {
    console.error('Failed to fetch owners')
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  fetchOwners()
})
</script>

<style scoped>
.owners-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.toolbar {
  display: flex;
  align-items: center;
}

.owners-card {
  background: #1e293b;
  border: 1px solid #334155;
}
</style>
