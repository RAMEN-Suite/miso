<script setup lang="ts">
import { computed } from "vue";
import type { ConfigFinding } from "../schemas/misoConfig.schema";

const props = defineProps<{
  findings: ConfigFinding[];
}>();

/** Problems first, since they are what keeps the app from starting */
const sortedFindings = computed<ConfigFinding[]>(() => [
  ...props.findings.filter((finding) => finding.severity === "problem"),
  ...props.findings.filter((finding) => finding.severity === "warning"),
]);
</script>

<template>
  <ul class="flex flex-col gap-1">
    <li
      v-for="(finding, index) in sortedFindings"
      :key="index"
      class="text-sm rounded px-2 py-1 border border-transparent border-l-4"
      :class="
        finding.severity === 'problem'
          ? 'bg-red-50 border-l-red-500 text-red-900'
          : 'bg-amber-50 border-l-amber-500 text-amber-900'
      "
    >
      <span class="font-medium">{{ finding.severity === "problem" ? "Problem" : "Warning" }}:</span>
      <template v-if="finding.path">
        <code class="text-xs break-all">{{ finding.path }}</code>
        <br />
      </template>
      <span class="whitespace-pre-wrap">{{ finding.message }}</span>
    </li>
  </ul>
</template>
