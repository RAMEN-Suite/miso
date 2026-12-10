<script setup lang="ts">
import { computed, ref } from "vue";
import { IconSpec, IconSpecInput } from "../models/types";
import { FALLBACK_NODE_ICON, normalizeIconSpec } from "../config/icons";
import { LUCIDE_ICON_PREFIX } from "../config/constants";

interface IconSpecProps {
  spec?: IconSpecInput;
  size?: number;
}

const props = withDefaults(defineProps<IconSpecProps>(), {
  spec: undefined,
  size: 16,
});

/** The image URL that failed to load; the fallback icon is shown instead as long as the spec has this URL */
const failedUrl = ref<string | undefined>();

const normalized = computed<IconSpec | null>(() => {
  const spec: IconSpec | null = normalizeIconSpec(props.spec);

  return spec?.kind === "url" && spec.url === failedUrl.value ? FALLBACK_NODE_ICON : spec;
});

const lucideClass = computed<string>(() => resolveLucideIconClass(normalized.value));

function resolveLucideIconClass(spec: IconSpec | null): string {
  if (spec?.kind !== "lucide") {
    return "";
  }

  return LUCIDE_ICON_PREFIX + spec.name;
}
</script>

<template>
  <img
    v-if="normalized?.kind === 'url'"
    class="app-icon"
    :src="normalized.url"
    alt=""
    :width="props.size"
    :height="props.size"
    @error="failedUrl = normalized.url"
  />
  <!--
    The `v-else` is load-bearing: without it this template is a fragment whenever no branch matches,
    and Vue then silently stops applying `class`/`style` passed in by the parent.
  -->
  <i v-else class="app-icon" :class="[lucideClass]" :style="{ fontSize: `${props.size}px` }" />
</template>

<style scoped>
.app-icon {
  display: block;
  line-height: var(--icon-size);
  flex: none;
}
</style>
