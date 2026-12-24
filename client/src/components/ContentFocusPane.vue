<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import Button from "primevue/button";
import { ContentFocus, ContentNode, IconSpec, ModelAttribute } from "../models/types";
import { resolveNodeIcon } from "../config/icons";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import TagAssignment from "./TagAssignment.vue";
import { useHierarchyStore } from "../store/hierarchy.ts";
import { useDeleteHierarchySelection } from "../composables/useDeleteHierarchySelection.ts";
import { getMediumAttributeName, getTypeLabelText, isSystemAttribute, isVisible } from "../utils/helper/modelHelper.ts";
import { useConfigStore } from "../store/config.ts";
import { filterBaseNodeLabels } from "../config/ramen.ts";
import TextPreview from "./TextPreview.vue";
import InlinePropertiesTable from "./InlinePropertiesTable.vue";
import NodeHistoryLine from "./NodeHistoryLine.vue";
import ParentCountHint from "./ParentCountHint.vue";
import ReferrerCountHint from "./ReferrerCountHint.vue";
import { cloneDeep } from "../utils/helper/helper.ts";
import { fillMissingProperties, useInlinePropertySave } from "../composables/useInlinePropertySave.ts";

const props = defineProps<{
  focus: ContentFocus;
}>();

const { hasPendingUpdates } = useHierarchyStore();
const { getContentAttributes, getModelContext } = useConfigStore();
const { deleteSelection } = useDeleteHierarchySelection();

const pane = useTemplateRef<HTMLDivElement>("pane");

// `contentNode` holds what the inputs show, `savedContent` what is saved
const contentNode = ref<ContentNode>(withAllProperties(props.focus.content));
const savedContent = ref<ContentNode>(cloneDeep(props.focus.content));

/** The Content's visible properties. The text body is shown in the preview, system attributes below the pane. */
const contentFields = computed<ModelAttribute[]>(() =>
  getContentAttributes(contentNode.value).filter(
    (field) =>
      field.attribute.name !== getMediumAttributeName(getModelContext(), contentNode.value) &&
      isVisible(getModelContext(), field) &&
      !isSystemAttribute(getModelContext(), field),
  ),
);

const { fieldStates, commitField, handleFieldInput, revertProperty } = useInlinePropertySave(
  () => contentNode.value,
  () => savedContent.value,
);

const icon = computed<IconSpec>(() => resolveNodeIcon(contentNode.value));
/** The Content's type label (e.g. "Text"), empty if it has none. Shown as the heading. */
const labelText = computed<string>(() => getTypeLabelText(getModelContext(), contentNode.value));

/** The type label shown in UI texts like button titles, "text" if the Content has none. */
const displayLabel = computed<string>(() => labelText.value || "text");

const editorUrl = computed<string>(() => `/contents/${contentNode.value.properties.uuid}`);

watch(
  () => props.focus.content.properties.uuid,
  () => {
    // Runs before the DOM switches, so a field that is still being edited is saved to the previous Content
    commitActiveField();

    contentNode.value = withAllProperties(props.focus.content);
    savedContent.value = cloneDeep(props.focus.content);
    fieldStates.value = {};
  },
);

onBeforeUnmount(commitActiveField);

/**
 * Blurs the focused element inside the pane, which saves it via the focusout/blur handlers.
 *
 * @returns {void} This function does not return any value.
 */
function commitActiveField(): void {
  const active: Element | null = document.activeElement;

  if (active instanceof HTMLElement && pane.value?.contains(active)) {
    active.blur();
  }
}

/**
 * A copy of the Content with every property of its type, so each field has an input value.
 *
 * @param {ContentNode} content - The Content.
 * @returns {ContentNode} The filled-in copy.
 */
function withAllProperties(content: ContentNode): ContentNode {
  const copy: ContentNode = cloneDeep(content);

  fillMissingProperties(copy, getContentAttributes(copy));

  return copy;
}
</script>

<template>
  <div ref="pane" class="content-focus-pane h-full flex flex-col items-center p-2">
    <div class="main grow flex flex-col w-full">
      <div class="buttons flex justify-between gap-1">
        <div class="buttons-start flex flex-wrap justify-start gap-1 min-w-0">
          <TagAssignment :node="contentNode" />
        </div>
        <div class="buttons-end flex justify-end gap-1"></div>
      </div>

      <div class="label-section">
        <h3 class="label-heading" aria-label="Type">
          <RAMENNodeIcon
            v-tooltip.hover.top="{ value: filterBaseNodeLabels(contentNode.nodeLabels).join(', '), showDelay: 50 }"
            :spec="icon"
            :size="30"
          />
          <span v-if="labelText" class="label-text">{{ labelText }}</span>
        </h3>
      </div>

      <div v-if="contentFields.length > 0" class="properties-pane">
        <InlinePropertiesTable
          :fields="contentFields"
          :properties="contentNode.properties"
          :field-states="fieldStates"
          @input="handleFieldInput"
          @commit="commitField"
          @revert="(field) => revertProperty(field.attribute.name)"
        />
      </div>

      <div class="content-preview">
        <TextPreview :text="contentNode.properties.text" :annotations="focus.annotations" />
      </div>
    </div>

    <div class="pane-footer">
      <div class="counts">
        <ParentCountHint v-if="(props.focus.content.meta?.parentCount ?? 0) > 1" :node="props.focus.content" />
        <ReferrerCountHint v-if="(props.focus.content.meta?.referrerCount ?? 0) > 0" :node="props.focus.content" />
      </div>
      <NodeHistoryLine :node="savedContent" class="history" />
    </div>

    <div class="buttons flex justify-center gap-2 pt-2">
      <Button
        as="a"
        :href="editorUrl"
        target="_blank"
        rel="noopener noreferrer"
        icon="icon-external-link"
        size="small"
        text
        label="Open in Editor"
        severity="contrast"
        title="Open in the editor"
      />
      <Button
        :disabled="hasPendingUpdates"
        icon="icon-trash"
        size="small"
        text
        :title="`Delete ${displayLabel}`"
        severity="danger"
        @click="deleteSelection"
      ></Button>
    </div>
  </div>
</template>

<style scoped>
.content-focus-pane,
.main {
  overflow-y: hidden;
}

.label-section {
  line-break: auto;
  min-height: 3rem;
  flex-shrink: 0;
  text-align: center;
  padding: 0 5px;

  h3 {
    margin: 0;
  }
}

.label-heading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.label-text {
  font-weight: bold;
  padding: 0.25rem 0.5rem;
}

/* Long property lists scroll, the text preview takes the remaining height */
.properties-pane {
  flex-shrink: 0;
  max-height: 50%;
  overflow-y: auto;
  margin-bottom: 0.5rem;
}

/* The preview clips its text itself, so this area never scrolls */
.content-preview {
  flex-grow: 1;
  min-height: 0;
  overflow: hidden;
}

.pane-footer {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  column-gap: 1rem;
  width: 100%;
  margin-top: 0.5rem;

  .counts {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .history {
    margin: 0;
  }
}
</style>
