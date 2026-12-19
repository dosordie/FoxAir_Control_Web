import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { api, type Register, type TransportId } from '../api'
import type { Page } from '../types/navigation'

const GROUP_ORDER = ['A', 'H', 'F', 'D', 'E', 'R', 'P', 'G', 'C', 'Z', 'SG', 'T']
const groupRank = (group: string) => {
  const rank = GROUP_ORDER.indexOf(group)
  return rank < 0 ? 99 : rank
}

/** Load metadata, then ask the server to refresh stale visible values. */
export function useRegisterCatalog(
  transport: Ref<TransportId>,
  page: Ref<Page>,
  invalidateSelection: () => void,
  favoriteIds: Readonly<Ref<number[] | undefined>> = ref(undefined),
) {
  const search = ref(''),
    selectedGroup = ref('')
  const registers = ref<Register[]>([])
  const catalogSize = ref(0),
    registerLoading = ref(false),
    catalogError = ref('')
  const registerGroups = ref<{ group: string; count: number }[]>([])
  const parametersOnly = computed(() => page.value !== 'registers')
  const orderedGroups = computed(() =>
    [...registerGroups.value].sort(
      (a, b) => groupRank(a.group) - groupRank(b.group) || a.group.localeCompare(b.group, 'de'),
    ),
  )
  let requestNumber = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  async function loadRegisters() {
    const request = ++requestNumber
    const source = transport.value
    registerLoading.value = true
    catalogError.value = ''
    try {
      const result = await api.registers(
        search.value,
        selectedGroup.value,
        favoriteIds.value,
        parametersOnly.value,
      )
      if (disposed || request !== requestNumber || source !== transport.value) return
      registers.value = result.items.map((row) =>
        source === 'cloud' ? row : { ...row, cloud: null },
      )
      catalogSize.value = result.catalog_size
      if (
        parametersOnly.value &&
        selectedGroup.value &&
        registers.value.length &&
        ['cloud', 'warmlink_raw', 'standard_modbus', 'display_modbus'].includes(source)
      ) {
        try {
          const refreshed = await api.refreshParameters(
            source,
            registers.value.map((row) => row.register),
          )
          if (disposed || request !== requestNumber || source !== transport.value) return
          registers.value = registers.value.map((row) => ({
            ...row,
            last: refreshed.values[String(row.register)] || row.last,
          }))
        } catch (error) {
          if (!disposed && request === requestNumber)
            catalogError.value =
              error instanceof Error ? error.message : 'Gruppe nicht aktualisiert'
        }
      }
    } catch (error) {
      if (disposed || request !== requestNumber) return
      catalogError.value =
        error instanceof Error ? error.message : 'Registerkatalog nicht erreichbar'
      registers.value = []
    } finally {
      if (!disposed && request === requestNumber) registerLoading.value = false
    }
  }
  watch(transport, () => {
    requestNumber += 1
    registers.value = []
    registerLoading.value = false
  })
  watch(
    [page, transport],
    ([currentPage], [previousPage]) => {
      requestNumber += 1
      registerLoading.value = false
      if (previousPage && previousPage !== currentPage) {
        selectedGroup.value = ''
        registers.value = []
        invalidateSelection()
      }
      if (currentPage === 'parameters' || currentPage === 'registers') void loadRegisters()
    },
    { immediate: true },
  )
  watch([search, selectedGroup, favoriteIds] as const, (current, previous) => {
    requestNumber += 1
    if (current[1] !== previous[1]) invalidateSelection()
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        if (page.value === 'parameters' || page.value === 'registers') void loadRegisters()
      },
      current[0] !== previous[0] ? 240 : 0,
    )
  })
  watch(
    parametersOnly,
    async (onlyParameters, _, cleanup) => {
      let active = true
      cleanup(() => {
        active = false
      })
      registerGroups.value = []
      try {
        const result = await api.registerGroups(onlyParameters)
        if (active && !disposed) registerGroups.value = result.items
      } catch {
        if (active && !disposed) registerGroups.value = []
      }
    },
    { immediate: true },
  )
  onBeforeUnmount(() => {
    disposed = true
    requestNumber += 1
    clearTimeout(timer)
  })
  return {
    search,
    selectedGroup,
    registers,
    catalogSize,
    registerLoading,
    catalogError,
    orderedGroups,
    loadRegisters,
  }
}
