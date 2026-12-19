import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, isTemporaryUpdateError, type UpdateStatus } from '../api'

const CHECK_INTERVAL = 15 * 60 * 1000
const UPDATE_TIMEOUT = 18 * 60 * 1000
const REQUEST_CONFIRMATION_TIMEOUT = 60000

export function useUpdateStatus() {
  const status = ref<UpdateStatus | null>(null)
  const healthVersion = ref('')
  const loading = ref(false)
  const error = ref('')
  const checkedAt = ref<Date | null>(null)
  let lastAttempt = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let updateTimer: ReturnType<typeof setTimeout> | undefined
  const followUntil = ref(0)
  let awaitingRequest = false

  function scheduleUpdateCheck() {
    clearTimeout(updateTimer)
    if (followUntil.value && !document.hidden && navigator.onLine) {
      const delay = Math.max(0, Math.min(3000, followUntil.value - Date.now()))
      updateTimer = setTimeout(() => void refresh(), delay)
    }
  }

  async function refresh(force = true) {
    if (loading.value || !navigator.onLine || (!force && Date.now() - lastAttempt < CHECK_INTERVAL))
      return
    lastAttempt = Date.now()
    const deadline = followUntil.value
    const previous = status.value
    loading.value = true
    error.value = ''
    try {
      status.value = await api.updateStatus()
      checkedAt.value = new Date()
      if (
        status.value.update_mode === 'container' &&
        (status.value.pending || status.value.running)
      ) {
        if (!followUntil.value || awaitingRequest) followUntil.value = Date.now() + UPDATE_TIMEOUT
        else if (Date.now() >= followUntil.value) followUntil.value = 0
        awaitingRequest = false
      } else if (deadline === followUntil.value) {
        const unchanged =
          status.value.current === previous?.current &&
          status.value.version === previous?.version &&
          status.value.last_result === previous?.last_result
        if (!awaitingRequest || !unchanged || Date.now() >= deadline) {
          if (awaitingRequest && unchanged)
            error.value = 'Die Update-Anforderung konnte nicht bestätigt werden.'
          followUntil.value = 0
          awaitingRequest = false
        }
      }
    } catch (failure) {
      const restarting = !!followUntil.value && isTemporaryUpdateError(failure)
      if (restarting && Date.now() >= followUntil.value) {
        error.value = 'Das Update-Ergebnis konnte noch nicht bestätigt werden.'
        followUntil.value = 0
        awaitingRequest = false
      } else if (!restarting) {
        error.value = failure instanceof Error ? failure.message : 'Update-Prüfung nicht erreichbar'
        followUntil.value = 0
        awaitingRequest = false
      }
    } finally {
      loading.value = false
      scheduleUpdateCheck()
    }
  }

  function followUpdate(uncertain = false) {
    awaitingRequest = uncertain
    followUntil.value = Date.now() + (uncertain ? REQUEST_CONFIRMATION_TIMEOUT : UPDATE_TIMEOUT)
    void refresh()
  }

  function checkVisible() {
    if (!document.hidden) void refresh(!!followUntil.value)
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
    followUntil.value = 0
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
    followingUpdate: computed(() => !!followUntil.value),
  }
}
