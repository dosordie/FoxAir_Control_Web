<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Search, ArrowRight } from 'lucide-vue-next'
import { api, type CloudRow, type Register, type RegisterValue, type TransportId } from '../api'
import PackedRegisterDetails from './PackedRegisterDetails.vue'
import ParameterEditor from './ParameterEditor.vue'
import ParameterRawValue from './ParameterRawValue.vue'
const props = defineProps<{
  rows: RegisterValue[]
  transport: TransportId
  cloudRows?: CloudRow[]
  canRead?: boolean
  canOperate?: boolean
}>()
const emit = defineEmits<{ parameters: []; refreshCloud: [] }>()
const open = ref(false)
const view = ref<'live' | 'registers' | 'cloud'>('live')
const query = ref('')
const showSettings = ref(true)
const showLive = ref(true)
const group = ref('')
const groups = ref<{ group: string; count: number }[]>([])
const entries = ref<Register[]>([])
const selected = ref<Register | null>(null)
const reading = ref(false)
const readValue = ref<RegisterValue | null>(null)
const searchError = ref('')
const readError = ref('')
type History = {
  current: string
  previous: string
  stamp: string
  version: number
  changedAt: number
}
const history = ref<Record<number, History>>({})
let source: TransportId | undefined
const text = (row: RegisterValue) => `${row.display_value ?? row.value} ${row.unit || ''}`.trim()

watch([open, view], async ([isOpen, mode], _, cleanup) => {
  if (!isOpen) return
  if (mode === 'cloud') emit('refreshCloud')
  if (mode !== 'registers' || groups.value.length) return
  let active = true
  cleanup(() => {
    active = false
  })
  try {
    const response = await api.registerGroups()
    if (active) groups.value = response.items
  } catch {
    /* The register search also works without group filters. */
  }
})

watch([open, view, query, group], ([isOpen, mode, term, selectedGroup], _, cleanup) => {
  if (!isOpen || mode !== 'registers') return
  let active = true
  selected.value = null
  entries.value = []
  searchError.value = ''
  const timer = setTimeout(async () => {
    try {
      const response = await api.registers(term, selectedGroup)
      if (active) entries.value = response.items
    } catch (error) {
      if (active)
        searchError.value =
          error instanceof Error ? error.message : 'Registerliste nicht erreichbar'
    }
  }, 200)
  cleanup(() => {
    active = false
    clearTimeout(timer)
  })
})

watch([selected, view, open, () => props.transport], () => {
  readValue.value = null
  readError.value = ''
})
function valueFor(entry: Register) {
  if (readValue.value?.register === entry.register) return readValue.value
  return props.rows.find((row) => row.register === entry.register) ?? entry.last
}
const cloudMatches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase('de')
  return (props.cloudRows ?? []).filter((row) =>
    [row.code, row.name, String(row.register ?? ''), row.group].some((value) =>
      value.toLocaleLowerCase('de').includes(term),
    ),
  )
})
async function readRegister(entry: Register) {
  if (!props.canRead || reading.value) return
  const transport = props.transport
  const current = () =>
    open.value &&
    view.value === 'registers' &&
    selected.value === entry &&
    transport === props.transport
  readError.value = ''
  reading.value = true
  try {
    const result = await api.read(entry.register, transport)
    if (current()) readValue.value = result
  } catch (error) {
    if (current())
      readError.value =
        error instanceof Error ? error.message : 'Register konnte nicht gelesen werden'
  } finally {
    reading.value = false
  }
}
// Track only this browser's received values. Timestamp-only updates do not flash.
watch(
  () => [props.transport, props.rows] as const,
  () => {
    if (source !== props.transport) {
      history.value = {}
      source = props.transport
    }
    for (const row of props.rows) {
      const prior = history.value[row.register]
      if (prior && Date.parse(row.timestamp) < Date.parse(prior.stamp)) continue
      const current = text(row)
      history.value[row.register] = {
        current,
        previous: prior && prior.current !== current ? prior.current : prior?.previous || '—',
        stamp: row.timestamp,
        changedAt: prior && prior.current !== current ? Date.now() : prior?.changedAt || 0,
        version: (prior?.version || 0) + (prior && prior.current !== current ? 1 : 0),
      }
    }
  },
  { deep: true, immediate: true },
)
const rows = computed(() => {
  const term = query.value.trim().toLocaleLowerCase('de')
  const unique = new Map<number, RegisterValue>()
  for (const row of props.rows) {
    if (!Number.isInteger(row.register) || row.value == null) continue
    const previous = unique.get(row.register)
    if (!previous || Date.parse(row.timestamp) >= Date.parse(previous.timestamp))
      unique.set(row.register, row)
  }
  return [...unique.values()]
    .filter(
      (row) =>
        (row.register < 1000 || row.register >= 1600 || showSettings.value) &&
        (row.register < 2000 || row.register >= 3000 || showLive.value) &&
        (!term ||
          [row.register, row.code, row.name].some((value) =>
            String(value || '')
              .toLocaleLowerCase('de')
              .includes(term),
          )),
    )
    .sort((a, b) => a.register - b.register)
})
function area(register: number) {
  if (register >= 91000 && register < 91200) return 'inverter'
  if (register >= 1000 && register < 1600) return 'settings'
  if (register >= 2000 && register < 3000) return 'status'
  if (register >= 3000) return 'display'
  return 'other'
}
</script>
<template>
  <section class="panel main-register-preview">
    <button
      class="register-preview-toggle"
      type="button"
      @click="open = !open"
      :aria-expanded="open"
    >
      <span
        ><span class="section-caption">REGISTER / FOXAIR_CONTROL</span
        ><strong>Registerbrowser</strong></span
      >
      <span
        >{{ open ? 'Schließen' : 'Anzeigen' }}
        <ChevronRight :size="17" :class="{ 'is-open': open }"
      /></span>
    </button>
    <template v-if="open">
      <div class="register-area-filters" aria-label="Registeransichten">
        <button type="button" :aria-pressed="view === 'live'" @click="view = 'live'">
          Empfangene Werte
        </button>
        <button type="button" :aria-pressed="view === 'registers'" @click="view = 'registers'">
          Alle Register
        </button>
        <button type="button" :aria-pressed="view === 'cloud'" @click="view = 'cloud'">
          Cloud-Codes
        </button>
      </div>
      <label class="search-box"
        ><Search :size="17" /><input
          v-model="query"
          placeholder="Register oder Code suchen"
          aria-label="Hauptfenster Register filtern"
      /></label>
      <template v-if="view === 'live'">
        <div class="register-area-filters" aria-label="Registerbereiche">
          <button type="button" :aria-pressed="showSettings" @click="showSettings = !showSettings">
            Einstellwerte
          </button>
          <button type="button" :aria-pressed="showLive" @click="showLive = !showLive">
            Livewerte
          </button>
        </div>
        <p class="browser-legend">
          <span>Einstellungen</span><span>Status</span> · {{ rows.length }} empfangene Register
        </p>
        <div
          class="register-browser-scroll"
          role="region"
          aria-label="Empfangene Modbus-Register"
          tabindex="0"
        >
          <table class="register-browser-table">
            <thead>
              <tr>
                <th>Register</th>
                <th class="browser-code">Code</th>
                <th>Bezeichnung</th>
                <th>Aktuell</th>
                <th title="Vorheriger abweichender Wert seit Öffnen dieser Übersicht">
                  Letzter Wert
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="row.register + '-' + (history[row.register]?.version || 0)"
                :class="[
                  'area-' + area(row.register),
                  {
                    'register-changed': Date.now() - (history[row.register]?.changedAt || 0) < 1000,
                    'is-stale': row.quality === 'stale',
                  },
                ]"
              >
                <td>{{ row.register }}</td>
                <td class="browser-code">{{ row.code || '—' }}</td>
                <td>
                  {{ row.name || 'Register ' + row.register }}
                </td>
                <td :title="new Date(row.timestamp).toLocaleString('de-DE')">{{ text(row) }}</td>
                <td class="previous-register-value">
                  {{ history[row.register]?.previous || '—' }}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!rows.length" class="empty-state">Noch keine Registerwerte vorhanden.</p>
        </div>
      </template>
      <template v-else-if="view === 'registers'">
        <label v-if="groups.length"
          >Parametergruppe
          <select v-model="group">
            <option value="">Alle</option>
            <option v-for="entry in groups" :key="entry.group" :value="entry.group">
              {{ entry.group === 'DIAG' ? 'Diagnose' : entry.group }}
            </option>
          </select>
        </label>
        <p v-if="searchError" role="alert">{{ searchError }}</p>
        <div
          class="register-browser-scroll"
          role="region"
          aria-label="Bekannte Register"
          tabindex="0"
        >
          <table class="register-browser-table">
            <thead>
              <tr>
                <th>Register</th>
                <th>Code</th>
                <th>Bezeichnung</th>
                <th>Wert</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="entry in entries" :key="entry.register">
                <tr>
                  <td>{{ entry.register }}</td>
                  <td>{{ entry.display_code || entry.code || '—' }}</td>
                  <td>
                    <button
                      class="back-link"
                      type="button"
                      :aria-expanded="selected?.register === entry.register"
                      @click="selected = selected === entry ? null : entry"
                    >
                      {{ entry.name }}
                    </button>
                  </td>
                  <td>
                    {{ valueFor(entry) ? text(valueFor(entry)!) : '—'
                    }}<small v-if="valueFor(entry)?.quality === 'stale'"> · veraltet</small>
                  </td>
                </tr>
                <tr v-if="selected?.register === entry.register">
                  <td colspan="4">
                    <p v-if="entry.description" class="parameter-description">
                      {{ entry.description }}
                    </p>
                    <ParameterRawValue :reading="valueFor(entry) ?? null" />
                    <PackedRegisterDetails :register="entry" :value="valueFor(entry) ?? null" />
                    <p v-if="readError" role="alert">{{ readError }}</p>
                    <p v-if="entry.read_transport && transport !== entry.read_transport">
                      Wähle Modbus Standard, um diesen Diagnosewert zu lesen.
                    </p>
                    <button
                      v-else-if="entry.register <= 65535"
                      class="outlined-action"
                      type="button"
                      :disabled="!canRead || reading"
                      @click="readRegister(entry)"
                    >
                      Register jetzt lesen
                    </button>
                    <ParameterEditor
                      v-if="entry.write_available && transport !== 'display_modbus'"
                      :key="transport + ':' + entry.register"
                      :register="entry"
                      :transport="transport"
                      :admin="!!canOperate"
                      :value="valueFor(entry)"
                      @read="readValue = $event"
                      @updated="readRegister(entry)"
                    />
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </template>
      <template v-else>
        <div class="register-browser-scroll" role="region" aria-label="Cloud-Codes" tabindex="0">
          <table class="register-browser-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Bezeichnung</th>
                <th>Wert</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in cloudMatches" :key="entry.code">
                <td>{{ entry.code }}</td>
                <td>
                  <details v-if="entry.description">
                    <summary>{{ entry.name }}</summary>
                    <p class="parameter-description">{{ entry.description }}</p>
                  </details>
                  <template v-else>{{ entry.name }}</template>
                </td>
                <td>
                  {{ entry.display_value ?? entry.value ?? '—' }} {{ entry.unit
                  }}<small v-if="entry.quality === 'stale'"> · veraltet</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <button class="outlined-action" type="button" @click="emit('parameters')">
        Parameter öffnen <ArrowRight :size="16" />
      </button>
    </template>
  </section>
</template>
