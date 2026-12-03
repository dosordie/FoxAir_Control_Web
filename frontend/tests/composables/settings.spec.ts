import { createApp, defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../../src/api'
import { useConnectionSettings } from '../../src/composables/useConnectionSettings'

vi.mock('../../src/api', () => ({ api: {
  cloudStatus: vi.fn(), cloudAccount: vi.fn(), warmlinkConfig: vi.fn(), cloudSave: vi.fn(),
  cloudDevices: vi.fn(), cloudScan: vi.fn(), cloudDeviceStatus: vi.fn(), saveWarmlinkConfig: vi.fn(),
} }))
let cleanup: (() => void) | undefined
function mount(loggedIn = true, secureContext = true) {
  const authenticated = ref(loggedIn), secure = ref(secureContext)
  const saved = vi.fn(), refresh = vi.fn()
  let state!: ReturnType<typeof useConnectionSettings>
  const app = createApp(defineComponent({ setup() { state = useConnectionSettings(authenticated, secure, saved, refresh); return () => null } }))
  app.mount(document.createElement('div'))
  cleanup = () => app.unmount()
  return { state, authenticated, saved }
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.cloudStatus).mockResolvedValue({ configured: true, username_configured: true, password_configured: true, device_configured: true, admin_enabled: true, storage: 'private' })
  vi.mocked(api.warmlinkConfig).mockResolvedValue({ host: '192.168.1.5', port: 2001, slave: 99, enabled: true, connection_mode: 'on_demand' })
  vi.mocked(api.cloudAccount).mockResolvedValue({ username: 'example-user', device_code: 'example-device' })
})
afterEach(() => cleanup?.())

it('cannot restore private fields when an account response arrives after logout', async () => {
  let finish!: (result: {username:string;device_code:string}) => void
  vi.mocked(api.cloudAccount).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const { state, authenticated } = mount()
  authenticated.value = false
  await nextTick()
  finish({ username: 'old-private-user', device_code: 'old-private-device' })
  await Promise.resolve(); await nextTick()
  expect(state.cloudUsername.value).toBe('')
  expect(state.cloudDeviceCode.value).toBe('')
  expect(state.lteConfig.value.enabled).toBe(false)
})

it.each([[false, true], [true, false]])('does not send settings without admin and secure context (%s, %s)', async (admin, secure) => {
  const { state, saved } = mount(admin, secure)
  state.cloudPassword.value = 'example-secret'
  await state.saveCloudSettings()
  expect(api.cloudSave).not.toHaveBeenCalled()
  expect(saved).not.toHaveBeenCalled()
})

it.each([1, 2])('discovers %i Cloud device(s) before persisting a selection', async (count) => {
  const devices = [
    { deviceCode: 'unit-one', deviceNickName: 'WP 1' },
    { deviceCode: 'unit-two', deviceNickName: 'WP 2' },
  ].slice(0, count)
  vi.mocked(api.cloudAccount).mockResolvedValueOnce({ username: '', device_code: '' })
  vi.mocked(api.cloudDevices).mockResolvedValueOnce({ items: devices, count })
  vi.mocked(api.cloudSave).mockResolvedValueOnce({
    configured: true, username_configured: true, password_configured: true,
    device_configured: true, admin_enabled: true, storage: 'web',
  })
  const { state, saved } = mount()
  await vi.waitFor(() => expect(state.accountLoading.value).toBe(false))
  state.cloudUsername.value = 'new-user'
  state.cloudPassword.value = 'test-secret'
  await state.discoverCloudDevices()
  expect(api.cloudDevices).toHaveBeenCalledWith('new-user', 'test-secret')
  expect(state.cloudDevices.value).toEqual(devices)
  expect(state.cloudDeviceCode.value).toBe(count === 1 ? 'unit-one' : '')
  expect(api.cloudSave).not.toHaveBeenCalled()
  if (count === 2) {
    await state.saveCloudSettings()
    expect(api.cloudSave).not.toHaveBeenCalled()
    state.cloudDeviceCode.value = 'unit-two'
  }
  await state.saveCloudSettings()
  expect(api.cloudSave).toHaveBeenCalledWith('', 'new-user', 'test-secret', devices.at(-1)?.deviceCode)
  expect(saved).toHaveBeenCalledWith('cloud')
  expect(state.cloudPassword.value).toBe('')
})
