<script setup lang="ts">
import { ElementStatus, EntityNode } from "../models/types";
import NodeCard from "./NodeCard.vue";
import { computed } from "vue";
import { filterBaseNodeLabels } from "../config/ramen.ts";

const props = withDefaults(
  defineProps<{
    node: EntityNode;
    /** The edit status shown as badge */
    status?: ElementStatus;
    mode: "edit" | "view";
    showBadge?: boolean;
    /** Locks the remove button temporarily, e.g. while a request is pending */
    disabled?: boolean;
  }>(),
  {
    status: "unchanged",
    showBadge: true,
    disabled: false,
  },
);

const emit = defineEmits<(e: "remove-node") => void>();

const htmlTitle = computed<string>(() => {
  return `Open ${filterBaseNodeLabels(props.node.nodeLabels).join(", ")} in external tool`;
});
</script>

<template>
  <!-- Opens the entity in the tool that manages Entities. The URL is resolved server-side. -->
  <NodeCard
    :node="props.node"
    :status="props.status"
    :mode="props.mode"
    :show-badge="props.showBadge"
    :disabled="props.disabled"
    :href="`/api/tools/tori/entity/${props.node.properties.uuid}`"
    :title="htmlTitle"
    @remove-node="emit('remove-node')"
  >
    <span class="wrap-break-word min-w-0">
      {{ props.node.properties.label }}
    </span>
  </NodeCard>
</template>
