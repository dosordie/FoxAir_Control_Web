import { createApp, defineComponent, h, nextTick, reactive } from 'vue'
import { describe, it, expect, vi } from 'vitest'
import { heatpumpState, fanIsRunning, currentTargetDelta, temperatureDifference } from '../src/telemetry'
import MainRegisterBrowser from '../src/components/MainRegisterBrowser.vue'
import { api, type RegisterValue, type TransportId } from '../src/api'

const stamp = '2026-11-19T20:00:00Z'
const now = Date.parse(stamp)
const row = (register: number, value: number): RegisterValue => ({register, raw:value, value, unit:'', quality:'observed', transport:'display_modbus', timestamp:stamp})
describe('home operating symbols', () => {
  it('keeps selected cooling and actual defrost enums separate', () => {
    const cooling = heatpumpState(row(1012, 2), row(2012, 0), null, now)
    expect(cooling.cooling).toBe(true)
    expect(cooling.defrost).toBe(false)
    const defrost = heatpumpState(row(1012, 3), row(2012, 2), null, now)
    expect(defrost.defrost).toBe(true)
    expect(defrost.label).toBe('Heizen + Warmwasser')
    expect(defrost.water).toBe(true)
  })
  it('hides defrost on a later ordinary run value or an old measurement', () => {
    expect(heatpumpState(null,row(2012,1),null,now).defrost).toBe(false)
    expect(heatpumpState(null,row(2012,2),null,now+300001).defrost).toBe(false)
    expect(heatpumpState(row(1012,4),row(2012,0),null,now).label).toBe('Kühlen + Warmwasser')
    expect(heatpumpState(row(1012,1),row(2012,1),{...row(1011,0),value:'Aus'},now).label).toBe('')
  })
})
it('sorts every received register numerically and tracks only changed values within the same source', async () => {
  const props = reactive({transport:'display_modbus' as TransportId, rows:[row(2091,10), row(1001,0), row(2014,350)]})
  const root = document.createElement('div'); document.body.append(root)
  const app = createApp(defineComponent({setup:()=>()=>h(MainRegisterBrowser,props)})); app.mount(root)
  try {
    (root.querySelector('.register-preview-toggle') as HTMLButtonElement).click(); await nextTick()
    const rows = () => Array.from(root.querySelectorAll('tbody tr'))
    expect(rows().map(tr=>tr.firstElementChild?.textContent)).toEqual(['1001','2014','2091'])
    expect(rows()[0]!.classList.contains('area-settings')).toBe(true)
    expect(rows()[1]!.classList.contains('area-status')).toBe(true)
    const initial = rows()[0]
    props.rows = [row(2091,10), {...row(1001,0),timestamp:'2026-11-19T20:00:01Z'}, row(2014,350)]
    await nextTick()
    expect(rows()[0]).toBe(initial)
    expect(rows()[0]!.querySelector('.previous-register-value')?.textContent).toBe('—')
    props.rows = [row(2091,10), {...row(1001,1),timestamp:'2026-11-19T20:00:02Z'}, row(2014,350)]
    await nextTick()
    expect(rows()[0]!.querySelector('.previous-register-value')?.textContent).toBe('0')
    expect(rows()[0]!.classList.contains('register-changed')).toBe(true)
    props.transport = 'warmlink_raw'
    await nextTick()
    expect(rows()[0]!.querySelector('.previous-register-value')?.textContent).toBe('—')
    const filter=(name:string)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent?.trim()===name)!
    filter('Livewerte').click();await nextTick();expect(rows()).toHaveLength(1)
    filter('Livewerte').click();await nextTick();expect(rows()).toHaveLength(3)
    filter('Einstellwerte').click();await nextTick();expect(rows()).toHaveLength(2)
    filter('Einstellwerte').click();await nextTick()
    const input = root.querySelector('input')!
    input.value = '2014';input.dispatchEvent(new Event('input'));await nextTick()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.firstElementChild?.textContent).toBe('2014')
  } finally { app.unmount();root.remove() }
})

it('finds and reads a diagnostic register inside the existing browser', async () => {
  const search = vi.spyOn(api, 'registers').mockResolvedValue({
    catalog_size: 1,
    items: [{ register: 6020, code: '', name: 'Wasserdurchfluss', description: 'Diagnosewert',
      group: 'DIAG', type: 'FLOW_M3H_X100', unit: 'm³/h', mode: 'read', write_available: false,
      value_map: {}, read_transport: 'standard_modbus' }],
  })
  const groups = vi.spyOn(api, 'registerGroups').mockResolvedValue({ items: [{ group: 'DIAG', count: 1 }] })
  const read = vi.spyOn(api, 'read').mockResolvedValue({ ...row(6020, 0), transport: 'standard_modbus' })
  const root = document.createElement('div')
  const app = createApp(MainRegisterBrowser, { rows: [], transport: 'standard_modbus', canRead: true })
  app.mount(root)
  try {
    const click = (name: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim() === name)!.click()
    root.querySelector<HTMLButtonElement>('.register-preview-toggle')!.click()
    await nextTick()
    click('Alle Register')
    await vi.waitFor(() => expect(root.textContent).toContain('Wasserdurchfluss'))
    expect(search).toHaveBeenLastCalledWith('', '')
    expect(read).not.toHaveBeenCalled()
    click('Wasserdurchfluss')
    await nextTick()
    click('Register jetzt lesen')
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(6020, 'standard_modbus'))
  } finally {
    app.unmount()
    search.mockRestore()
    groups.mockRestore()
    read.mockRestore()
  }
})

describe('dashboard temperature differences', () => {
  const supply = { ...row(2046, 40), value: '40,3' }
  const inlet = row(2045, 36)
  const target = { ...row(2014, 39), source_code: '2014' }
  it('calculates supply minus effective target and supply minus inlet', () => {
    expect(currentTargetDelta(supply, target)).toBe(1.3)
    expect(currentTargetDelta(inlet, target)).toBe(-3)
    expect(temperatureDifference(supply, inlet)).toBe(4.3)
  })
  it('rejects stale, absent or blank readings and a baseline R02 setpoint', () => {
    expect(currentTargetDelta(supply, { ...target, source_code: 'R02' })).toBeNull()
    expect(currentTargetDelta(supply, { ...target, quality: 'stale' })).toBeNull()
    expect(temperatureDifference({ ...supply, value: '' }, inlet)).toBeNull()
    expect(temperatureDifference(supply, { ...inlet, quality: 'stale' })).toBeNull()
    expect(temperatureDifference(supply, null)).toBeNull()
  })
})

describe('fan operating values', () => {
  it('animates with valid fan or compressor data even without a power reading', () => {
    expect(fanIsRunning(null, null, [row(2074, 300)], now)).toBe(true)
    expect(fanIsRunning(null, row(2072, 30), [], now)).toBe(true)
  })
  it('stops on zero fan speeds or expired or missing data', () => {
    expect(fanIsRunning(row(1011, 1), row(2072, 30), [row(2074, 0)], now)).toBe(false)
    expect(fanIsRunning(row(1011, 1), row(2072, 30), [row(2074, 300)], now + 300001)).toBe(false)
    expect(fanIsRunning(row(1011, 0), null, [], now)).toBe(false)
    expect(fanIsRunning(null, null, [], now)).toBe(false)
  })
})
