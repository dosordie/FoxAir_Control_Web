<script setup lang="ts">
import { computed } from 'vue'
import type { Register, RegisterValue } from '../api'

const props = defineProps<{ register: Register; value: RegisterValue | null }>()
const fields = computed(() => {
  const fields = props.register.byte_fields
  const raw = props.value?.transport === 'cloud' ? null : props.value?.raw
  return (['low', 'high'] as const).flatMap((position) => {
    const field = fields?.[position]
    if (!field) return []
    const byte = raw == null ? null : (raw >> (position === 'high' ? 8 : 0)) & 255
    return [
      {
        position,
        ...field,
        value: byte == null ? '—' : (field.value_map?.[String(byte)] ?? byte),
      },
    ]
  })
})
</script>

<template>
  <section v-if="fields.length" aria-label="Teilwerte">
    <h3 class="parameter-description-title">Teilwerte</h3>
    <div v-for="field in fields" :key="field.position" class="detail-metadata">
      <span
        >{{ field.code }} {{ field.name }} <strong>{{ field.value }}</strong></span
      >
      <small v-if="field.description">{{ field.description }}</small>
    </div>
  </section>
</template>
