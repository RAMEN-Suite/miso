<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from "vue";
import { injectTextEditor } from "../composables/useTextEditor";
import Panel from "primevue/panel";
import Button from "primevue/button";
import Popover from "primevue/popover";
import { type IncompleteStructuralNode, type ToCItem, findNodePosByUuid } from "../editors/text/src";
import { useEditStructuralAnnotation } from "../composables/useEditStructuralAnnotation.ts";
import EditorToCItem from "./EditorToCItem.vue";

interface ProblemEntry {
  key: string;
  label: string;
  title: string;
  uuid: string;
}

const { activeBlockKeys, tiptap, tableOfContent, incompleteStructuralNodes } = injectTextEditor();
const { openStructuralAnnotationEditor, revealStructuralAnnotation } = useEditStructuralAnnotation();

const expandedKeys = ref<Set<string>>(new Set());
const isCollapsed = ref<boolean>(false);

const problemsPopover = useTemplateRef<InstanceType<typeof Popover>>("problemsPopover");
const problemEntries = ref<ProblemEntry[]>([]);
let problemsAnchor: HTMLElement | null = null;

// Only on selection changes, so a row collapsed by hand stays collapsed until the cursor moves to another block
watch(activeBlockKeys, (keys: ReadonlySet<string>) => expandAroundActiveBlocks(tableOfContent.value, keys), {
  immediate: true,
});

/**
 * Expands the rows that contain a block the selection touches, e.g. the table and row around a cell with the cursor.
 * Never collapses rows.
 *
 * @param {ToCItem[]} items - The rows to check, then their children
 * @param {ReadonlySet<string>} activeKeys - The keys of the blocks the selection touches
 * @returns {void} This function does not return any value.
 */
function expandAroundActiveBlocks(items: ToCItem[], activeKeys: ReadonlySet<string>): void {
  items
    .filter((item) => activeKeys.has(item.key))
    .forEach((item) => {
      if (item.children.some((child) => activeKeys.has(child.key))) {
        expandedKeys.value.add(item.key);
      }

      expandAroundActiveBlocks(item.children, activeKeys);
    });
}

function handleToggle(key: string): void {
  if (expandedKeys.value.has(key)) {
    expandedKeys.value.delete(key);
  } else {
    expandedKeys.value.add(key);
  }
}

function handleNodeClick(node: ToCItem) {
  if (!tiptap.value) {
    return;
  }

  // Resolved on click since items carry no positions (they would shift with every edit)
  const pos: number | null = findNodePosByUuid(tiptap.value.state.doc, node.key);

  if (pos === null) {
    return;
  }

  tiptap.value.chain().setTextSelection(pos).focus().run();

  const domNode = tiptap.value.view.nodeDOM(pos);

  // This does not work reliably, maybe CSS attributes on scroll containers need to be more strict...
  if (domNode instanceof Element) {
    domNode.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

/**
 * Toggles the problems popover with the problems in the given blocks (including their line breaks), one entry per reason.
 * Clicking another problems button while it's open moves it there instead of only closing it.
 *
 * @param {Event} event - The click event of the problems button, the popover's anchor
 * @param {ReadonlySet<string>} blockKeys - The keys of the blocks whose problems the button shows
 * @returns {void} This function does not return any value.
 */
function handleOpenProblems(event: Event, blockKeys: ReadonlySet<string>): void {
  const anchor = event.currentTarget as HTMLElement;

  if (problemsAnchor === anchor) {
    problemsPopover.value?.hide();

    return;
  }

  const problems: IncompleteStructuralNode[] = incompleteStructuralNodes.value.filter((node) => blockKeys.has(node.blockUuid));

  // Numbered per type (`lb 1`, `lb 2`), so several line breaks of one paragraph can be told apart
  const entries: ProblemEntry[] = problems.flatMap((node) => {
    const sameType: IncompleteStructuralNode[] = problems.filter(({ type }) => type === node.type);
    const label: string = sameType.length > 1 ? `${node.type} ${sameType.indexOf(node) + 1}` : node.type;

    return node.problems.map((reason) => ({
      key: `${node.uuid}-${reason}`,
      label: `${label}: ${reason}`,
      title: `Open ${label} to fix it`,
      uuid: node.uuid,
    }));
  });

  // Closes a popover open at another button first: hiding and showing in the same tick would keep it at the old
  // anchor, and showing after the hide keeps the hide handler from forgetting the new anchor
  problemsPopover.value?.hide();
  void nextTick(() => {
    problemEntries.value = entries;
    problemsAnchor = anchor;
    problemsPopover.value?.show(event, anchor);
  });
}

/**
 * Closes the problems popover, moves the caret to the problem's node, so it's clear which one is meant, and opens its
 * annotation in the modal.
 *
 * @param {string} uuid - The uuid of the problematic node
 * @returns {void} This function does not return any value.
 */
function handleProblemClick(uuid: string): void {
  problemsPopover.value?.hide();
  revealStructuralAnnotation(uuid);
}

/**
 * Forgets the anchor once the popover closes, however it was closed, so the next click opens it again.
 *
 * @returns {void} This function does not return any value.
 */
function handleProblemsHide(): void {
  problemsAnchor = null;
}
</script>

<template>
  <Panel
    v-model:collapsed="isCollapsed"
    class="toc-container mb-4"
    toggleable
    :toggle-button-props="{
      severity: 'secondary',
      title: 'Expand or collapse',
      rounded: true,
      text: true,
    }"
  >
    <template #header>
      <div class="header flex items-center gap-2">
        <i class="icon-table-of-contents" aria-hidden="true"></i>
        Table of Contents
        <!-- Only while collapsed, the rows show the problems otherwise -->
        <Button
          v-if="isCollapsed && incompleteStructuralNodes.length > 0"
          icon="icon-circle-exclamation-point"
          severity="danger"
          text
          rounded
          size="small"
          aria-haspopup="true"
          :title="`${incompleteStructuralNodes.length} problem(s) in the text`"
          :aria-label="`Show ${incompleteStructuralNodes.length} problem(s) in the text`"
          @click.stop="handleOpenProblems($event, new Set(incompleteStructuralNodes.map((node) => node.blockUuid)))"
        />
      </div>
    </template>
    <template #toggleicon="{ collapsed }">
      <i :class="`icon-chevron-${collapsed ? 'down' : 'up'}`"></i>
    </template>
    <div class="table-of-contents">
      <template v-if="tiptap">
        <template v-if="tableOfContent.length === 0">
          <div class="empty-state">
            <p>Start editing your document to see the outline.</p>
          </div>
        </template>
        <template v-else>
          <ul role="tree" aria-label="Table of Contents" class="w-full text-sm">
            <EditorToCItem
              v-for="item in tableOfContent"
              :key="item.key"
              :item="item"
              :expanded-keys="expandedKeys"
              :level="1"
              @item-click="handleNodeClick"
              @toggle="handleToggle"
              @edit="openStructuralAnnotationEditor($event.key)"
              @open-problems="handleOpenProblems"
            />
          </ul>
        </template>
      </template>
    </div>
  </Panel>
  <Popover ref="problemsPopover" :pt="{ content: { class: 'p-1!' } }" @hide="handleProblemsHide">
    <ul class="flex flex-col">
      <li v-for="entry in problemEntries" :key="entry.key">
        <button
          type="button"
          class="problem-entry flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left text-sm text-red-600"
          :title="entry.title"
          @click="handleProblemClick(entry.uuid)"
        >
          <i class="icon-circle-exclamation-point" aria-hidden="true"></i>
          {{ entry.label }}
        </button>
      </li>
    </ul>
  </Popover>
</template>

<style scoped>
.toc-container {
  outline: 1px solid var(--p-primary-color);
}

/* A custom header, so it takes the weight of a plain panel title (e.g. Metadata) from the theme */
.header {
  font-weight: var(--p-panel-title-font-weight);
}

.problem-entry:hover,
.problem-entry:focus-visible {
  background: var(--p-content-hover-background);
}
</style>
