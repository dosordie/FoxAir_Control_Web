import { createApp, defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, type Register, type TransportId } from '../../src/api'
import { useRegisterCatalog } from '../../src/composables/useRegisterCatalog'
import type { Page } from '../../src/types/navigation'

vi.mock('../../src/api', () => ({ api: { registers: vi.fn(), registerGroups: vi.fn(), refreshParameters: vi.fn() } }))
let cleanup: (() => void) | undefined
function mount(page: Page = 'home') {
  let state!: ReturnType<typeof useRegisterCatalog>
  const app = createApp(defineComponent({ setup() { state = useRegisterCatalog(ref<TransportId>('warmlink_raw'), ref<Page>(page), vi.fn()); return () => null } }))
  app.mount(document.createElement('div'))
  cleanup = () => app.unmount()
  return state
}
const row: Register = { register:1105,code:'D01',group:'D',name:'Example',description:'',unit:'°C',type:'TEMP1',mode:'r/w',write_available:false,value_map:{} }
beforeEach(() => { vi.useFakeTimers(); vi.mocked(api.registerGroups).mockResolvedValue({items:[]}) })
afterEach(() => { cleanup?.(); cleanup=undefined; vi.useRealTimers() })

it('does not let an older search response overwrite the latest catalog result', async () => {
  let finish!: (value:{items:Register[];catalog_size:number})=>void
  vi.mocked(api.registers).mockReturnValueOnce(new Promise(resolve=>{finish=resolve})).mockResolvedValueOnce({items:[row],catalog_size:896})
  const state=mount()
  const older=state.loadRegisters()
  state.search.value='D01'
  await nextTick()
  await state.loadRegisters()
  finish({items:[{...row,code:'OLD'}],catalog_size:1})
  await older
  expect(state.registers.value.map(item=>item.code)).toEqual(['D01'])
  expect(state.catalogSize.value).toBe(896)
})

it('discards responses after the catalog owner has been removed', async () => {
  let finish!: (value:{items:Register[];catalog_size:number})=>void
  vi.mocked(api.registers).mockReturnValueOnce(new Promise(resolve=>{finish=resolve}))
  const state=mount(),pending=state.loadRegisters()
  cleanup?.();cleanup=undefined
  finish({items:[row],catalog_size:896})
  await pending
  expect(state.registers.value).toEqual([])
})

it('orders the main groups and refreshes the selected visible group', async () => {
  vi.mocked(api.registerGroups).mockResolvedValue({items:['SG','C','D','H','A'].map(group=>({group,count:1}))})
  vi.mocked(api.registers).mockResolvedValue({items:[row],catalog_size:896})
  vi.mocked(api.refreshParameters).mockResolvedValue({values:{'1105':{register:1105,raw:25,value:2.5,unit:'°C',transport:'warmlink_raw',timestamp:'2026-11-17T08:00:00Z',quality:'cached'}},updated:1,status:'updated'})
  const state=mount()
  await Promise.resolve(); await nextTick()
  expect(state.orderedGroups.value.map(item=>item.group)).toEqual(['A','H','D','C','SG'])
  expect(api.registerGroups).toHaveBeenLastCalledWith(true)
  state.selectedGroup.value='D'
  await nextTick()
  await state.loadRegisters()
  expect(api.registers).toHaveBeenLastCalledWith('', 'D', undefined, true)
  expect(api.refreshParameters).toHaveBeenLastCalledWith('warmlink_raw',[1105])
  expect(state.registers.value[0].last?.value).toBe(2.5)
})

it('lists diagnostics in the catalog without refreshing them automatically', async () => {
  vi.mocked(api.refreshParameters).mockClear()
  const diagnostic: Register = {...row, register:6020, group:'DIAG', read_transport:'standard_modbus'}
  vi.mocked(api.registers).mockResolvedValue({items:[diagnostic],catalog_size:896})
  const state=mount('registers')
  state.selectedGroup.value='DIAG'
  await nextTick()
  await state.loadRegisters()
  expect(state.registers.value).toEqual([{...diagnostic,cloud:null}])
  expect(api.registers).toHaveBeenLastCalledWith('', 'DIAG', undefined, false)
  expect(api.refreshParameters).not.toHaveBeenCalled()
})
