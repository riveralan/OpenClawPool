<template>
  <div class="dashboard-container">
    <el-container>
      <el-aside width="240px" class="sidebar">
        <div class="logo">
          <el-icon size="28"><龙虾 /></el-icon>
          <span>OpenClaw Pool</span>
        </div>

        <el-menu
          :default-active="activeIndex"
          class="sidebar-menu"
          @select="handleMenuSelect"
        >
          <el-menu-item index="/instances">
            <el-icon><List /></el-icon>
            <span>实例列表</span>
          </el-menu-item>

          <el-menu-item index="/resources">
            <el-icon><Monitor /></el-icon>
            <span>资源监控</span>
          </el-menu-item>

          <el-menu-item index="/owners">
            <el-icon><User /></el-icon>
            <span>归属查询</span>
          </el-menu-item>

          <el-menu-item index="/channel-upgrade">
            <el-icon><Refresh /></el-icon>
            <span>渠道升级</span>
          </el-menu-item>
        </el-menu>

        <div class="sidebar-footer">
          <el-button text @click="handleLogout">
            <el-icon><SwitchButton /></el-icon>
            退出登录
          </el-button>
        </div>
      </el-aside>

      <el-main class="main-content">
        <router-view />
      </el-main>
    </el-container>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { List, Monitor, User, Refresh, SwitchButton } from '@element-plus/icons-vue'

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()

const activeIndex = computed(() => route.path)

function handleMenuSelect(index: string) {
  router.push(index)
}

function handleLogout() {
  authStore.logout()
  router.push('/login')
}
</script>

<style scoped>
.dashboard-container {
  height: 100vh;
  background: #0f172a;
}

.sidebar {
  background: #1e293b;
  border-right: 1px solid #334155;
  display: flex;
  flex-direction: column;
}

.logo {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 20px;
  color: #f8fafc;
  font-size: 20px;
  font-weight: 600;
  border-bottom: 1px solid #334155;
}

.sidebar-menu {
  background: transparent;
  border: none;
  flex: 1;
}

.sidebar-menu .el-menu-item {
  color: #94a3b8;
  height: 56px;
  line-height: 56px;
}

.sidebar-menu .el-menu-item:hover,
.sidebar-menu .el-menu-item.is-active {
  background: #334155;
  color: #f8fafc;
}

.sidebar-footer {
  padding: 16px;
  border-top: 1px solid #334155;
}

.main-content {
  padding: 24px;
  overflow-y: auto;
}
</style>
