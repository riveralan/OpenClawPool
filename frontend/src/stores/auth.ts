import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { login as apiLogin } from '@/api'

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(localStorage.getItem('openclaw_manager_token'))
  const user = ref<string | null>(null)

  const isAuthenticated = computed(() => !!token.value)

  async function login(username: string, password: string) {
    const result = await apiLogin(username, password)
    if (result.success && result.data) {
      token.value = result.data.token
      user.value = result.data.user
      localStorage.setItem('openclaw_manager_token', result.data.token)
      return true
    }
    return false
  }

  function logout() {
    token.value = null
    user.value = null
    localStorage.removeItem('openclaw_manager_token')
  }

  return { token, user, isAuthenticated, login, logout }
})
