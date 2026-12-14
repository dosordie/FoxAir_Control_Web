<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  reading: {
    value: string | number | null
    raw?: number | null
    quality: string
    transport: string
  } | null
}>()

const cloud = computed(() => props.reading?.transport === 'cloud')
const value = computed(() => (cloud.value ? props.reading?.value : props.reading?.raw))
const present = computed(() => value.value != null && value.value !== '')
</script>

<template>
  <span
    :class="{ 'is-stale': present && reading?.quality === 'stale' }"
    :title="
      cloud
        ? 'Originalwert in der API-Skalierung der Cloud'
        : 'Tatsächlich gelesenes Modbus-Registerwort'
    "
  >
    {{ cloud ? 'Rohwert (Cloud)' : 'Rohwert' }}
    <strong>
      {{ present ? value : '—'
      }}<template v-if="present && reading?.quality === 'stale'"> · veraltet</template>
    </strong>
  </span>
</template>
