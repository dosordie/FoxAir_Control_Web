import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, type UpdateStatus } from '../api'

const CHECK_INTERVAL = 15 * 60 * 1000
const UPDATE_TIMEOUT = 18 * 60 * 1000

export function useUpdateStatus() {
  const status = ref<UpdateStatus | null>(null)
  const healthVersion = ref('')
  const loading = ref(false)
  const error = ref('')
  const checkedAt = ref<Date | null>(null)
  let lastAttempt = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let updateTimer: ReturnType<typeof setTimeout> | undefined
  let followUntil = 0

  function scheduleUpdateCheck() {
    clearTimeout(updateTimer)
    if (Date.now() < followUntil && !document.hidden && navigator.onLine) {
      updateTimer = setTimeout(() => void refresh(), 3000)
    }
  }

  async function refresh(force = true) {
    if (loading.value || !navigator.onLine || (!force && Date.now() - lastAttempt < CHECK_INTERVAL))
      return
    lastAttempt = Date.now()
    const following = followUntil
    loading.value = true
    error.value = ''
    try {
      status.value = await api.updateStatus()
      checkedAt.value = new Date()
      if (status.value.update_mode === 'container') {
        if (status.value.pending || status.value.running) {
          if (!followUntil) followUntil = Date.now() + UPDATE_TIMEOUT
        } else if (following === followUntil) {
          followUntil = 0
        }
      }
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'Update-Prüfung nicht erreichbar'
    } finally {
      loading.value = false
      scheduleUpdateCheck()
    }
  }

  function followUpdate() {
    followUntil = Date.now() + UPDATE_TIMEOUT
    void refresh()
  }

  function checkVisible() {
    if (!document.hidden) void refresh(Date.now() < followUntil)
  }

  function checkOnline() {
    if (!document.hidden) void refresh()
  }

  onMounted(() => {
    void api
      .health()
      .then((health) => {
        healthVersion.value = health.version
      })
      .catch(() => {})
    checkVisible()
    timer = setInterval(checkVisible, CHECK_INTERVAL)
    document.addEventListener('visibilitychange', checkVisible)
    window.addEventListener('online', checkOnline)
  })

  onBeforeUnmount(() => {
    clearInterval(timer)
    clearTimeout(updateTimer)
    followUntil = 0
    document.removeEventListener('visibilitychange', checkVisible)
    window.removeEventListener('online', checkOnline)
  })

  return {
    status,
    version: computed(() => status.value?.version || healthVersion.value),
    loading,
    error,
    checkedAt,
    refresh,
    followUpdate,
  }
}
