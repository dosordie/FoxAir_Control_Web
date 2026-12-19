import { createApp, defineComponent, h, nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import UpdatePanel from '../src/components/UpdatePanel.vue'
import { useUpdateStatus } from '../src/composables/useUpdateStatus'
let cleanup: (() => void) | undefined
afterEach(() => { cleanup?.(); vi.unstubAllGlobals(); vi.useRealTimers() })
async function render(update: boolean, mode = 'release', installed = true, lastResult = null as string | null) {
  const updateInfo = {
    version: update ? '0.1.0' : '0.2.0', available_version: update ? '0.2.0' : '0.1.0',
    current: 'a'.repeat(40), deployed: 'a'.repeat(40), remote: 'b'.repeat(40),
    build_consistent: true, build_ready: true, update_available: update,
    update_mode: mode, installed, pending: false, running: false,
    remote_build: null, last_result: lastResult,
  }
  const root = document.createElement('div'); document.body.append(root)
  const app = createApp(UpdatePanel, { admin: true, secure: true, updateInfo }); app.mount(root)
  cleanup = () => { app.unmount(); root.remove() }
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await nextTick(); await nextTick()
  return root
}
it('does not mistake an older latest release with another SHA for a new version', async () => {
  const root = await render(false)
  expect(root.textContent).toContain('Kein neueres freigegebenes Release verfügbar')
  expect(root.textContent).not.toContain('Neue Version verfügbar')
  expect([...root.querySelectorAll('button')].find(b => b.textContent?.includes('Jetzt über GitHub'))?.disabled).toBe(true)
})
it('offers a ready newer release based on the server version decision', async () => {
  const root = await render(true)
  expect(root.textContent).toContain('Freigegebenes Release 0.2.0 ist verfügbar')
  expect([...root.querySelectorAll('button')].find(b => b.textContent?.includes('Jetzt über GitHub'))?.disabled).toBe(false)
})

it('offers in-app installation only when the Docker helper is ready', async () => {
  const root = await render(true, 'container', true, 'Update installiert.')
  expect([...root.querySelectorAll('button')].find(b => b.textContent?.includes('Update installieren'))?.disabled).toBe(false)
  expect(root.querySelector('[role=status]')?.textContent).toContain('Update installiert.')
})

it('keeps Compose instructions for containers without a helper', async () => {
  const root = await render(true, 'container', false)
  expect(root.textContent).toContain('Docker Compose oder Portainer')
  expect(root.textContent).not.toContain('Update installieren')
})

async function mountDockerUpdate(requestStatus: number, statusChecks: Response[]) {
  vi.useFakeTimers()
  const idle = {
    update_mode: 'container', installed: true, update_available: true, build_ready: true,
    pending: false, running: false, version: '0.1.23', available_version: '0.1.24',
    current: 'a', last_result: null,
  }
  const request = vi.fn(async () => new Response('{}', { status: requestStatus }))
  const checks = [Response.json(idle), ...statusChecks]
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/health') return Response.json({ version: idle.version })
    if (path === '/api/update/request') return request()
    if (path === '/api/update/status') return checks.shift() ?? Response.json(idle)
    throw new Error(`Unexpected request: ${path}`)
  })
  const root = document.createElement('div')
  const app = createApp(defineComponent({
    setup() {
      const state = useUpdateStatus()
      return () => h(UpdatePanel, {
        admin: true, secure: true, updateInfo: state.status.value,
        followingUpdate: state.followingUpdate.value, checkError: state.error.value,
        onRequested: state.followUpdate,
      })
    },
  }))
  app.mount(root)
  cleanup = () => app.unmount()
  await vi.advanceTimersByTimeAsync(0)
  const button = [...root.querySelectorAll('button')].find(item => item.textContent?.includes('Update installieren'))
  expect(button?.disabled).toBe(false)
  button!.click()
  await vi.advanceTimersByTimeAsync(0)
  return { root, request, button }
}

const dockerResult = (lastResult: string, version: string) => Response.json({
  update_mode: 'container', installed: true, update_available: false, build_ready: true,
  pending: false, running: false, version, current: version === '0.1.23' ? 'a' : 'b', last_result: lastResult,
})

it('waits through an HTTP 503 during the restart and shows the confirmed version', async () => {
  const { root, button } = await mountDockerUpdate(200, [
    new Response('', { status: 503 }), dockerResult('Update installiert.', '0.1.24'),
  ])
  expect(root.querySelector('.read-error')).toBeNull()
  expect(root.querySelector('[role=status]')?.textContent).toContain('prüft den Update-Status')
  expect(button?.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(3000)
  expect(root.querySelector('[role=status]')?.textContent).toContain('Update installiert.')
  expect(root.textContent).toContain('0.1.24')
})

it('checks the result after an unconfirmed POST without resubmitting the update', async () => {
  const { root, request } = await mountDockerUpdate(503, [
    new Response('', { status: 503 }),
    dockerResult('Die vorherige Version wurde wiederhergestellt.', '0.1.23'),
  ])
  expect(root.querySelector('.read-error')).toBeNull()
  await vi.advanceTimersByTimeAsync(3000)
  expect(root.querySelector('[role=status]')?.textContent).toContain('wiederhergestellt')
  expect(request).toHaveBeenCalledOnce()
})

it('still shows a rejected update request immediately', async () => {
  const { root, request } = await mountDockerUpdate(409, [])
  expect(root.querySelector('.read-error')?.textContent).toContain('HTTP 409')
  expect(root.querySelector('[role=status]')).toBeNull()
  expect(request).toHaveBeenCalledOnce()
})

it('ends the confirmation wait if an ambiguous request never starts an update', async () => {
  const { root, request, button } = await mountDockerUpdate(503, [])
  expect(root.querySelector('.read-error')).toBeNull()
  await vi.advanceTimersByTimeAsync(60000)
  expect(root.querySelector('.read-error')?.textContent).toContain('konnte nicht bestätigt werden')
  expect(button?.disabled).toBe(false)
  expect(request).toHaveBeenCalledOnce()
})
