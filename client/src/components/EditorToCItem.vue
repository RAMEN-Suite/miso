<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";
import { type ToCItem, getSubtreeKeys } from "../editors/text/src";
import { ellipsize } from "../utils/helper/helper.ts";
import { useTiptapStore } from "../store/tiptap";

// Unchanged items keep their identity across transactions (see buildDocChildren), so Vue skips re-rendering
// them: a row only re-renders when its own item changes or its key is toggled in the reactive `expandedKeys`.
const props = defineProps<{
  item: ToCItem;
  expandedKeys: ReadonlySet<string>;
  level: number;
}>();

const emit = defineEmits<{
  itemClick: [item: ToCItem];
  toggle: [key: string];
  edit: [item: ToCItem];
  openProblems: [event: Event, blockKeys: ReadonlySet<string>];
}>();

const { incompleteStructuralNodes } = useTiptapStore();

const hasChildren = computed<boolean>(() => props.item.children.length > 0);
const isExpanded = computed<boolean>(() => props.expandedKeys.has(props.item.key));

/** The row and the rows below it: a problem anywhere in them is shown on the row, expanded or not. */
const problemBlockKeys = computed<ReadonlySet<string>>(() => new Set(getSubtreeKeys(props.item)));

// A number, so the row only re-renders when the count changes, not on every document change
const problemCount = computed<number>(
  () => incompleteStructuralNodes.value.filter((node) => problemBlockKeys.value.has(node.blockUuid)).length,
);

const displayedText = computed<string>(() => ellipsize(props.item.data.text, 20));
const displayedLabel = computed<string>(() => {
  const item: ToCItem = props.item;

  if (item.data.nodeType === "heading") {
    return `h${item.data.level}`;
  } else if (item.data.nodeType === "paragraph") {
    return "p";
  } else {
    return item.data.type;
  }
});

function handleNodeSelect(): void {
  emit("itemClick", props.item);
}

function handleToggle(): void {
  emit("toggle", props.item.key);
}

function handleArrowRight(): void {
  if (hasChildren.value && !isExpanded.value) {
    handleToggle();
  }
}

function handleArrowLeft(): void {
  if (isExpanded.value) {
    handleToggle();
  }
}
</script>

<template>
  <li role="treeitem" :aria-level="level" :aria-expanded="hasChildren ? isExpanded : undefined" aria-selected="false">
    <div class="toc-row flex items-center gap-0">
      <button
        v-if="hasChildren"
        type="button"
        class="toggle-button flex items-center justify-center"
        :title="isExpanded ? 'Collapse' : 'Expand'"
        tabindex="-1"
        @click="handleToggle"
      >
        <i :class="`icon-chevron-${isExpanded ? 'down' : 'right'}`" aria-hidden="true"></i>
      </button>
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/no-static-element-interactions -- Only extends the click area of the focusable button next to it -->
      <span v-else class="toggle-button flex items-center justify-center" @click="handleNodeSelect">
        <i class="icon-minus" aria-hidden="true"></i>
      </span>
      <div
        class="pl-1 flex items-center gap-4 grow"
        tabindex="0"
        role="button"
        :title="`Go to ${displayedLabel}`"
        @click="handleNodeSelect"
        @keydown.enter="handleNodeSelect"
        @keydown.space.prevent="handleNodeSelect"
        @keydown.right.prevent="handleArrowRight"
        @keydown.left.prevent="handleArrowLeft"
      >
        <span> {{ displayedLabel }} </span>
        <small class="preview-text italic">
          {{ displayedText }}
        </small>
      </div>
      <Button
        v-if="problemCount > 0"
        icon="icon-exclamation-mark"
        severity="danger"
        outlined
        rounded
        text
        size="small"
        aria-haspopup="true"
        :title="`${problemCount} problem(s) in ${displayedLabel}`"
        :aria-label="`Show ${problemCount} problem(s) in ${displayedLabel}`"
        @click.stop="emit('openProblems', $event, problemBlockKeys)"
      />
      <div class="row-actions flex items-center">
        <Button
          icon="icon-pencil"
          severity="secondary"
          text
          rounded
          size="small"
          :title="`Show and edit details of ${displayedLabel}`"
          :aria-label="`Show and edit details of ${displayedLabel}`"
          @click="emit('edit', props.item)"
        />
      </div>
    </div>
    <ul v-if="hasChildren && isExpanded" role="group" class="pl-4">
      <EditorToCItem
        v-for="child in item.children"
        :key="child.key"
        :item="child"
        :expanded-keys="expandedKeys"
        :level="level + 1"
        @item-click="emit('itemClick', $event)"
        @toggle="emit('toggle', $event)"
        @edit="emit('edit', $event)"
        @open-problems="(event: Event, blockKeys: ReadonlySet<string>) => emit('openProblems', event, blockKeys)"
      />
    </ul>
  </li>
</template>

<style scoped>
.toggle-button {
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  border-radius: 50%;
  color: var(--p-text-muted-color);
}

button.toggle-button {
  cursor: pointer;
  transition: background-color 0.15s;

  &:hover {
    background: var(--row-button-hover-background);
  }
}

.toc-row {
  /* Translucent, so the buttons stand out on the hovered row */
  --row-button-hover-background: color-mix(in srgb, currentColor 12%, transparent);
  --p-button-text-secondary-hover-background: var(--row-button-hover-background);

  cursor: pointer;
  border-radius: var(--p-content-border-radius);
  transition: background-color 0.15s;

  &:hover {
    background: var(--p-content-hover-background);
  }

  .preview-text,
  .row-actions {
    opacity: 0;
    transition: opacity 0.1s;
  }

  &:hover :is(.preview-text, .row-actions),
  &:has(:focus-visible) :is(.preview-text, .row-actions) {
    opacity: 1;
  }
}
</style>
