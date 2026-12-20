<script setup lang="ts">
import { computed } from "vue";
import { ElementStatus } from "../models/types";
import { capitalize } from "../utils/helper/helper";

const props = withDefaults(
  defineProps<{
    status: ElementStatus;
    badgeStyle?: "character" | "dot";
  }>(),
  {
    badgeStyle: "dot",
  },
);

/** The color of each status; `unchanged` shows no badge */
const STATUS_COLORS: Record<ElementStatus, string> = {
  added: "var(--p-green-600)",
  created: "var(--p-green-600)",
  deleted: "var(--p-red-600)",
  modified: "var(--p-orange-500)",
  removed: "var(--p-red-600)",
  unchanged: "transparent",
};

const capital = computed<string>(() => props.status.charAt(0).toUpperCase());
const htmlTitle = computed<string>(() => capitalize(props.status));
const color = computed<string>(() => STATUS_COLORS[props.status]);
</script>

<template>
  <span
    v-if="props.status !== 'unchanged'"
    :class="`badge-${props.badgeStyle}`"
    :style="{ '--badge-color': color }"
    :title="htmlTitle"
    role="img"
    :aria-label="htmlTitle"
    >{{ props.badgeStyle === "character" ? capital : "" }}</span
  >
</template>

<style scoped>
.badge-character {
  color: var(--badge-color);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
}

.badge-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--badge-color);
}
</style>
