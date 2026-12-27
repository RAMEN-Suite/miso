<script setup lang="ts">
import { useTemplateRef, computed, ref, watchEffect, type CSSProperties } from "vue";
import { useConfigStore } from "../store/config";
import { capitalize } from "../utils/helper/helper";
import AnnotationButton from "./AnnotationButton.vue";
import { ModelAnnotationShape } from "../models/types";
import { shapeRefOf } from "../utils/helper/modelHelper";
import { useAnnotateSelection } from "../composables/useAnnotateSelection";
import { injectTextEditor } from "../composables/useTextEditor";
import { HEADING_LEVELS } from "../editors/text/src/config/editor";
import type { TextBlockType, TextEditorCommands } from "../editors/text/src";
import { nativeTypeIcon } from "../editors/text/src/config/constants";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import Button from "primevue/button";
import Divider from "primevue/divider";
import Select from "primevue/select";
import TableInsertPopover from "./TableInsertPopover.vue";
import TieredMenu from "primevue/tieredmenu";
import { MenuItem, MenuItemCommandEvent } from "primevue/menuitem";
import Tabs from "primevue/tabs";
import TabList from "primevue/tablist";
import Tab from "primevue/tab";
import TabPanels from "primevue/tabpanels";
import TabPanel from "primevue/tabpanel";

const { getAnnotationRepresentation } = useConfigStore();
const { editor, selectedShapeRefs, shapes: editorShapes } = injectTextEditor();
const hasAnnotationGroups = computed<boolean>(() => editorShapes.value.hasGroups);
const { annotateBlock, annotateInline } = useAnnotateSelection();

const selectedTab = ref<"annotations" | "structure">("structure");

const tabProps = {
  pt: { root: { class: "px-3! py-2!" } },
} as const;

/** Matches the look of {@linkcode AnnotationButton} so structure and annotation buttons line up. */
const structureButtonProps = {
  severity: "secondary",
  outlined: true,
  raised: true,
  style: { height: "35px", width: "35px" },
} as const;

const annotationCategories = computed(() => Object.entries(editorShapes.value.inlineByGroup));

const selectedCategory = ref<string>("");

const blockClassificationShapes = computed<ModelAnnotationShape[]>(() =>
  editorShapes.value.structure.filter((shape) => getAnnotationRepresentation(shape) === "blockClassification"),
);

/** Font size per heading level in the block type dropdown, so options preview their size like in a word processor. */
const HEADING_OPTION_FONT_SIZES = {
  1: "1.5rem",
  2: "1.3rem",
  3: "1.15rem",
  4: "1rem",
  5: "0.9rem",
  6: "0.8rem",
} as const satisfies Record<(typeof HEADING_LEVELS)[number], string>;

const blockTypeOptions: { label: string; value: TextBlockType; style: CSSProperties }[] = [
  { label: "Paragraph", value: "paragraph", style: {} },
  ...HEADING_LEVELS.map((level: (typeof HEADING_LEVELS)[number]) => ({
    label: `Heading ${level}`,
    value: level,
    style: { fontSize: HEADING_OPTION_FONT_SIZES[level], fontWeight: 600, lineHeight: 1.2 },
  })),
];

/** Block type at the caret, drives the block type Select. `null` outside paragraphs and headings. */
const currentBlockType = computed<TextBlockType | null>({
  get: () => editor.value?.state.getBlockType() ?? null,
  set: (value: TextBlockType | null) => {
    if (value !== null) {
      editor.value?.commands.setBlockType(value);
    }
  },
});

watchEffect(() => {
  if (!selectedCategory.value && annotationCategories.value.length > 0) {
    selectedCategory.value = annotationCategories.value[0][0];
  }
});

const tablePopover = useTemplateRef<InstanceType<typeof TableInsertPopover>>("table-popover");
const tableMenu = useTemplateRef<InstanceType<typeof TieredMenu>>("table-menu");
const tableMenuItems = ref<MenuItem[]>([]);

/**
 * The table commands of the editor, for the menu items.
 *
 * @returns {TextEditorCommands["table"] | undefined} The commands, `undefined` without an editor.
 */
function table(): TextEditorCommands["table"] | undefined {
  return editor.value?.commands.table;
}

/**
 * Builds the table menu model. Rebuilt on each open (see `openTableMenu`) so that `disabled` reflects the
 * current caret position, which a static model wouldn't follow.
 *
 * @returns {MenuItem[]} The tiered menu items
 */
function buildTableMenuItems(): MenuItem[] {
  const inTable: boolean = editor.value?.state.isInTable() ?? false;

  return [
    {
      label: "Insert table",
      title: "Insert table",
      // Rendered by the `itemicon` slot, it may be any icon spec
      iconSpec: nativeTypeIcon("table"),
      command: (e: MenuItemCommandEvent) => tablePopover.value?.toggle(e.originalEvent),
    },
    { label: "Delete table", icon: "icon-trash-2", command: () => table()?.delete() },

    { separator: true },
    {
      label: "Add",
      title: "Add row or column",
      icon: "icon-plus",
      disabled: !inTable,
      items: [
        { label: "Row above", title: "Add row above", command: () => table()?.addRowBefore() },
        { label: "Row below", title: "Add row below", command: () => table()?.addRowAfter() },
        { label: "Column left", title: "Add column left", command: () => table()?.addColumnBefore() },
        { label: "Column right", title: "Add column right", command: () => table()?.addColumnAfter() },
      ],
    },
    {
      label: "Delete",
      title: "Delete row or column",
      icon: "icon-minus",
      disabled: !inTable,
      items: [
        { label: "Delete row", title: "Delete row", command: () => table()?.deleteRow() },
        { label: "Delete column", title: "Delete column", command: () => table()?.deleteColumn() },
      ],
    },
    {
      label: "Merge / Split",
      title: "Merge or split cells",
      icon: "icon-move-horizontal",
      disabled: !inTable,
      items: [
        { label: "Merge cells", title: "Merge cells", command: () => table()?.mergeCells() },
        { label: "Split cell", title: "Split cell", command: () => table()?.splitCell() },
        { label: "Merge or split", title: "Merge or split cell", command: () => table()?.mergeOrSplit() },
      ],
    },
    {
      label: "Header",
      title: "Toggle header cells, row or column",
      icon: "icon-list",
      disabled: !inTable,
      items: [
        {
          label: "Toggle header cell",
          title: "Toggle header for the selected cells",
          command: () => table()?.toggleLabelCells(),
        },
        {
          label: "Toggle header row",
          title: "Toggle header for the first row",
          command: () => table()?.toggleLabelRow(),
        },
        {
          label: "Toggle header column",
          title: "Toggle header for the first column",
          command: () => table()?.toggleLabelColumn(),
        },
      ],
    },
  ];
}

/**
 * Opens the TieredMenu for table commands.
 *
 * @param {PointerEvent} event - The click event
 * @returns {void} This function does not return any value
 */
function openTableMenu(event: Event): void {
  tableMenuItems.value = buildTableMenuItems();
  tableMenu.value?.toggle(event);
}
</script>

<template>
  <Tabs v-model:value="selectedTab">
    <TabList>
      <Tab
        value="structure"
        title="Structure elements (paragraphs, lists, tables etc.) and their classifications"
        v-bind="tabProps"
      >
        <span class="flex items-center gap-1.5"><i class="icon-file-text" />Document</span>
      </Tab>
      <Tab value="annotations" title="Annotations" v-bind="tabProps">
        <span class="flex items-center gap-1.5"><i class="icon-highlighter" />Annotations</span>
      </Tab>
    </TabList>
    <TabPanels :pt="{ root: { style: { padding: 0 } } }">
      <TabPanel value="structure">
        <div class="buttons flex flex-wrap items-center gap-1">
          <!-- eslint-disable vuejs-accessibility/form-control-has-label -- Eslint config does not recognize PrimeVue's component -->
          <Select
            v-model="currentBlockType"
            class="block-type-select"
            :options="blockTypeOptions"
            option-label="label"
            option-value="value"
            placeholder="Block type"
            title="Change block type"
            aria-label="Change block type"
          >
            <template #option="{ option }">
              <span :style="option.style">{{ option.label }}</span>
            </template>
          </Select>
          <Button
            v-tooltip.hover.top="{ value: 'list', showDelay: 50 }"
            v-bind="structureButtonProps"
            aria-label="List"
            :class="{ 'is-active': editor?.state.isInList() }"
            @click="editor?.commands.toggleList()"
          >
            <template #icon><RAMENNodeIcon :spec="nativeTypeIcon('bulletList')" /></template>
          </Button>
          <Button
            v-tooltip.hover.top="{ value: 'table', showDelay: 50 }"
            v-bind="structureButtonProps"
            aria-label="Table"
            aria-haspopup="true"
            :class="{ 'is-active': editor?.state.isInTable() }"
            @click="openTableMenu($event)"
          >
            <template #icon><RAMENNodeIcon :spec="nativeTypeIcon('table')" /></template>
          </Button>
          <Button
            v-tooltip.hover.top="{ value: 'line break', showDelay: 50 }"
            v-bind="structureButtonProps"
            aria-label="Line break"
            @click="editor?.commands.insertLineBreak()"
          >
            <template #icon><RAMENNodeIcon :spec="nativeTypeIcon('hardBreak')" /></template>
          </Button>
          <template v-if="blockClassificationShapes.length > 0">
            <Divider layout="vertical" class="mx-3! self-stretch" />
            <AnnotationButton
              v-for="shape in blockClassificationShapes"
              :key="shapeRefOf(shape)"
              v-tooltip.hover.top="{ value: shape.type, showDelay: 50 }"
              severity="secondary"
              :disabled="!selectedShapeRefs.includes(shapeRefOf(shape))"
              :class="{ 'is-active': true }"
              :shape="shape"
              @clicked="annotateBlock($event)"
            >
              {{ shape.type }}
            </AnnotationButton>
          </template>
        </div>
      </TabPanel>
      <TabPanel value="annotations">
        <Tabs v-if="hasAnnotationGroups" v-model:value="selectedCategory">
          <TabList>
            <Tab v-for="[category, shapes] in annotationCategories" :key="category" :value="category" v-bind="tabProps">
              {{ capitalize(category) }} ({{ shapes.length }})
            </Tab>
          </TabList>
          <TabPanels :pt="{ root: { style: { padding: 0 } } }">
            <TabPanel v-for="[category, shapes] in annotationCategories" :key="category" :value="category">
              <div class="buttons">
                <AnnotationButton
                  v-for="shape in shapes"
                  :key="shapeRefOf(shape)"
                  :disabled="!selectedShapeRefs.includes(shapeRefOf(shape))"
                  :shape="shape"
                  @clicked="annotateInline($event)"
                />
              </div>
            </TabPanel>
          </TabPanels>
        </Tabs>
        <div v-else class="buttons">
          <AnnotationButton
            v-for="shape in annotationCategories.flatMap(([, shapes]) => shapes)"
            :key="shapeRefOf(shape)"
            :disabled="!selectedShapeRefs.includes(shapeRefOf(shape))"
            :shape="shape"
            @clicked="annotateInline($event)"
          />
        </div>
      </TabPanel>
    </TabPanels>
  </Tabs>

  <TieredMenu
    ref="table-menu"
    :model="tableMenuItems"
    popup
    :pt="{
      submenuLabel: { style: { display: 'none' } },
      item: ({ context }) => ({ title: context.item.title }),
    }"
  >
    <template #itemicon="{ item, class: iconClass }">
      <RAMENNodeIcon v-if="item.iconSpec" :spec="item.iconSpec" :class="iconClass" />
      <span v-else-if="item.icon" :class="[item.icon, iconClass]" />
    </template>
  </TieredMenu>
  <TableInsertPopover ref="table-popover" />
</template>

<style scoped>
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 2px;
  padding-top: 8px;
}

.block-type-select {
  min-width: 9rem;
  height: 35px;
  align-items: center;
}
</style>
