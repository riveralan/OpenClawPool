import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { public: true }
    },
    {
      path: '/',
      component: () => import('@/views/DashboardView.vue'),
      meta: { requiresAuth: true },
      children: [
        { path: '', redirect: '/instances' },
        { path: 'instances', name: 'instances', component: () => import('@/views/InstancesView.vue') },
        { path: 'resources', name: 'resources', component: () => import('@/views/ResourcesView.vue') },
        { path: 'owners', name: 'owners', component: () => import('@/views/OwnersView.vue') },
        { path: 'channel-upgrade', name: 'channel-upgrade', component: () => import('@/views/ChannelUpgradeView.vue') },
      ]
    }
  ]
})

router.beforeEach((to, _from, next) => {
  const authStore = useAuthStore()
  if (!to.meta.public && !authStore.isAuthenticated) {
    next('/login')
  } else {
    next()
  }
})

export default router
