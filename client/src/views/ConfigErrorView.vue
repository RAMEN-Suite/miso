<script setup lang="ts">
import ConfigFindingsList from "../components/ConfigFindingsList.vue";
import type { ConfigFinding } from "../schemas/misoConfig.schema";

defineProps<{
  /** The findings of the config checks, problems and warnings */
  findings: ConfigFinding[];
}>();
</script>

<template>
  <div class="p-6 flex flex-col gap-3 max-w-4xl">
    <p>The configuration can't be used. Fix these problems in the config file, then reload the page.</p>
    <ConfigFindingsList :findings="findings" />
  </div>
</template>
