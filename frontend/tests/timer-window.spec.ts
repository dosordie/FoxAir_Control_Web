import { createApp, defineComponent, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { api, type TransportId } from '../src/api'
import { useTimerSummary } from '../src/composables/useTimerSummary'
import type { Page } from '../src/types/navigation'
import { inM1Window } from '../src/timerWindow'

const timer = {
  enabled: true, stale: false, max_kw: 3,
  window: { start: 6 * 60, end: 22 * 60, days: 1 }, // Monday
}
const onMonday = (hours: number, minutes = 0) => new Date(2026, 10, 23, hours, minutes)

it('uses selected days and includes the start but excludes the end', () => {
  expect(inM1Window(timer, onMonday(5, 59))).toBe(false)
  expect(inM1Window(timer, onMonday(6))).toBe(true)
  expect(inM1Window(timer, onMonday(22))).toBe(false)
  expect(inM1Window(timer, new Date(2026, 10, 24, 10))).toBe(false)
  expect(inM1Window({ ...timer, enabled: false }, onMonday(10))).toBe(false)
  expect(inM1Window({ ...timer, stale: true }, onMonday(10))).toBe(false)
  expect(inM1Window({ ...timer, stale: true }, onMonday(10), true)).toBe(true)
  expect(inM1Window({ ...timer, stale: true, enabled: false }, onMonday(10), true)).toBe(false)
  expect(inM1Window({ ...timer, stale: true, window: null }, onMonday(10), true)).toBe(false)
  expect(inM1Window({ ...timer, window: null }, onMonday(10))).toBe(false)
})

it('carries a Sunday window through midnight into Monday', () => {
  const overnight = { ...timer, window: { start: 22 * 60, end: 6 * 60, days: 1 << 6 } }
  expect(inM1Window(overnight, new Date(2026, 10, 22, 23))).toBe(true)
  expect(inM1Window(overnight, onMonday(5, 59))).toBe(true)
  expect(inM1Window(overnight, onMonday(6))).toBe(false)
  expect(inM1Window(overnight, onMonday(23))).toBe(false)
})

it('keeps the last known Display-Modbus timer on the tile without a stale marker', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(onMonday(10))
  const request = vi.spyOn(api, 'timerM1')
    .mockResolvedValueOnce({ ...timer, stale: true })
    .mockResolvedValue({ enabled: null, max_kw: null, window: null, stale: true })
  let summary!: ReturnType<typeof useTimerSummary>
  const app = createApp(defineComponent({ setup() {
    summary = useTimerSummary(ref<Page>('home'), ref<TransportId>('display_modbus'), ref(false), ref(true))
    return () => null
  } }))
  app.mount(document.createElement('div'))
  try {
    await nextTick()
    expect(summary.m1Limit.value?.max_kw).toBe(3)
    expect(summary.m1Limit.value?.stale).toBe(true)
    expect(summary.m1InWindow.value).toBe(true)
    expect(summary.m1Stale.value).toBe(false)
    await vi.advanceTimersByTimeAsync(30000)
    expect(request).toHaveBeenCalledTimes(2)
    expect(summary.m1Limit.value?.max_kw).toBe(3)
    expect(summary.m1InWindow.value).toBe(true)
  } finally {
    app.unmount()
    request.mockRestore()
    vi.useRealTimers()
  }
})
