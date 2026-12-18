<script setup lang="ts">
import { computed } from "vue";
import { SYSTEM_ATTRIBUTE_DISPLAY, SYSTEM_ATTRIBUTE_TYPES, type SystemAttribute } from "../config/systemAttributes";
import type { BaseNodeProperties, Node } from "../models/types";
import { useConfigStore } from "../store/config";
import { formatPropertyValue } from "../utils/helper/helper";
import { getClassifierRef, getSystemAttributes, isEmptyValue } from "../utils/helper/modelHelper";

/** One shown stamp: an icon with its meaning as tooltip and for screen readers */
interface HistoryPart {
  icon: string;
  label: string;
  value: string;
}

const props = defineProps<{
  /** The node whose stamped system attributes are shown */
  node: Node<BaseNodeProperties>;
}>();

const { getModelContext } = useConfigStore();

/** The node's system attributes with a value, by system attribute */
const stamps = computed<Partial<Record<SystemAttribute, string>>>(() => {
  const context = getModelContext();
  const classifierRef: string | null = getClassifierRef(context, props.node);
  const properties = props.node.properties as unknown as Record<string, unknown>;
  const result: Partial<Record<SystemAttribute, string>> = {};

  Object.entries(classifierRef ? getSystemAttributes(context, classifierRef) : {}).forEach(([role, entry]) => {
    const value: unknown = properties[entry.attribute.name];

    if (isEmptyValue(value)) {
      return;
    }

    if (typeof value === "string" && SYSTEM_ATTRIBUTE_TYPES[role as SystemAttribute] === "DateTime") {
      result[role as SystemAttribute] = formatLocalDateTime(value);
    } else {
      result[role as SystemAttribute] = formatPropertyValue(value, context, entry);
    }
  });

  return result;
});

/** Created (with the creator) and modified, only the parts with a value */
const parts = computed<HistoryPart[]>(() => {
  const { CREATED_AT, CREATED_BY, MODIFIED_AT } = stamps.value;
  const result: HistoryPart[] = [];

  if (CREATED_AT) {
    result.push({ ...SYSTEM_ATTRIBUTE_DISPLAY.CREATED_AT, value: CREATED_BY ? `${CREATED_AT}, ${CREATED_BY}` : CREATED_AT });
  }

  if (MODIFIED_AT) {
    result.push({ ...SYSTEM_ATTRIBUTE_DISPLAY.MODIFIED_AT, value: MODIFIED_AT });
  }

  return result;
});

/**
 * Formats a stamped date-time in the browser's locale and time zone: a stamp is a real point in time, unlike entered
 * date-times, which are shown as entered (in UTC).
 *
 * @param {string} stored - The stored ISO value.
 * @returns {string} The formatted value, or the stored one if it isn't a valid date.
 */
function formatLocalDateTime(stored: string): string {
  const date: Date = new Date(stored);

  if (Number.isNaN(date.getTime())) {
    return stored;
  }

  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
</script>

<template>
  <p v-if="parts.length > 0" class="node-history-line">
    <span v-for="part in parts" :key="part.label" class="node-history-part" :title="part.label">
      <i :class="part.icon" aria-hidden="true"></i>
      <span class="sr-only">{{ part.label }}</span>
      {{ part.value }}
    </span>
  </p>
</template>

<style scoped>
.node-history-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  column-gap: 1rem;
  margin: 0.5rem 0 0;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}

.node-history-part {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
</style>
