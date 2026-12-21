<script setup lang="ts">
import { computed, ref, toRaw, useId, useTemplateRef } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Popover from "primevue/popover";
import Select from "primevue/select";
import type {
  AppearanceOverride,
  AppearanceVariant,
  HighlightTextStyle,
  MarkerStyle,
  TextAnnotationAppearance,
} from "../external";
import type { StylingCase, VariantProperty } from "../utils/attributes";
import { withKey } from "../utils/configUpdate";
import { STICKY_BELOW_SECTION_HEADING } from "../utils/formLayout";
import HighlightStyleInput from "./HighlightStyleInput.vue";
import MarkerInput from "./MarkerInput.vue";
import TermHint from "./TermHint.vue";

/** A tab of a configured value: the case and where it is in the variants */
interface CaseTab extends StylingCase {
  variantIndex: number;
  label: string;
  /** Why the case can't apply, `undefined` if it can */
  problem?: string;
}

const props = defineProps<{
  appearance: TextAnnotationAppearance | undefined;
  properties: VariantProperty[];
  /** Decides whether the cases are styled with highlights or markers */
  extent: "range" | "zeroPoint";
}>();

const emit = defineEmits<{
  "update:highlight": [value: HighlightTextStyle | undefined];
  "update:marker": [value: MarkerStyle | undefined];
  "update:variants": [value: AppearanceVariant[] | undefined];
}>();

/** The selected case, `undefined` for the default styling */
const selected = defineModel<StylingCase | undefined>("selected");

const panelId: string = useId();
const popover = useTemplateRef<InstanceType<typeof Popover>>("popover");

/** The case whose tab is edited in the form, `undefined` when a tab is added */
const editedCase = ref<StylingCase>();
/** The attribute and value in the form */
const newAttributeRef = ref<string>();
const newValue = ref<string>("");

const variants = computed<AppearanceVariant[]>(() => props.appearance?.variants ?? []);

/** One tab per configured value, in the order of the config (later ones win) */
const caseTabs = computed<CaseTab[]>(() =>
  variants.value.flatMap((variant, variantIndex) => {
    const attribute: VariantProperty | undefined = attributeOf(variant.property);

    return Object.keys(variant.values).map((value) => ({
      attributeRef: variant.property,
      value,
      variantIndex,
      label: `${attribute?.name ?? variant.property} = ${value}`,
      problem: problemOf(attribute, variant.property, value),
    }));
  }),
);

/** The tab of the selected case; the default tab if it is gone (e.g. removed) */
const selectedTab = computed<CaseTab | undefined>(() =>
  caseTabs.value.find((tab) => tab.attributeRef === selected.value?.attributeRef && tab.value === selected.value.value),
);

/** The override of the selected case */
const selectedOverride = computed<AppearanceOverride | undefined>(() =>
  selectedTab.value ? variants.value[selectedTab.value.variantIndex]?.values[selectedTab.value.value] : undefined,
);

const newAttribute = computed<VariantProperty | undefined>(() => attributeOf(newAttributeRef.value));

/** The attributes that have tabs; once one has, the others can't get any, so no two tabs apply to the same annotation */
const styledAttributeRefs = computed<Set<string>>(() => new Set(variants.value.map((variant) => variant.property)));

/** The attributes to choose from; only the one with tabs once there are any, unless the edited tab is the only one */
const attributeOptions = computed<(VariantProperty & { disabled: boolean })[]>(() => {
  const isOnlyTab: boolean = editedCase.value !== undefined && caseTabs.value.length === 1;

  return props.properties.map((attribute) => ({
    ...attribute,
    disabled: !isOnlyTab && styledAttributeRefs.value.size > 0 && !styledAttributeRefs.value.has(attribute.attributeRef),
  }));
});

/** The options of the chosen attribute; the ones of other tabs can't be chosen */
const valueOptions = computed<{ value: string; disabled: boolean }[]>(() =>
  (newAttribute.value?.options ?? []).map((value) => ({ value, disabled: isOtherTab(newAttributeRef.value, value) })),
);

/** Why the form can't be submitted, `undefined` if it can */
const submitBlockedReason = computed<string | undefined>(() => {
  const value: string = newValue.value.trim();

  if (!newAttributeRef.value || value === "") {
    return "Choose an attribute and a value";
  } else if (isOtherTab(newAttributeRef.value, value)) {
    return "This case has a tab already";
  } else {
    return undefined;
  }
});

/** Adds the case with a copy of the default styling to the variant of its attribute, or as a new variant, and selects it */
function addCase(attributeRef: string, value: string): void {
  const index: number = variants.value.findIndex((variant) => variant.property === attributeRef);
  const override: AppearanceOverride = defaultOverride();

  if (index === -1) {
    emit("update:variants", [...variants.value, { property: attributeRef, values: { [value]: override } }]);
  } else {
    setOverride(index, value, override);
  }

  selected.value = { attributeRef, value };
}

function attributeOf(attributeRef: string | undefined): VariantProperty | undefined {
  return props.properties.find((attribute) => attribute.attributeRef === attributeRef);
}

/** A copy of the default styling of the extent, as the start of a new case */
function defaultOverride(): AppearanceOverride {
  const appearance: TextAnnotationAppearance = toRaw(props.appearance) ?? {};

  if (props.extent === "range") {
    return appearance.highlight ? { highlight: structuredClone(toRaw(appearance.highlight)) } : {};
  } else {
    return appearance.marker ? { marker: structuredClone(toRaw(appearance.marker)) } : {};
  }
}

function hasTab(attributeRef: string | undefined, value: string): boolean {
  return caseTabs.value.some((tab) => tab.attributeRef === attributeRef && tab.value === value);
}

/** Whether a tab other than the edited one has the case */
function isOtherTab(attributeRef: string | undefined, value: string): boolean {
  const isEdited: boolean = editedCase.value?.attributeRef === attributeRef && editedCase.value?.value === value;

  return !isEdited && hasTab(attributeRef, value);
}

function isSelected(tab: CaseTab | undefined): boolean {
  return tab === undefined ? selectedTab.value === undefined : selectedTab.value === tab;
}

/**
 * Moves a case to another attribute or value and keeps its styling.
 *
 * @param {CaseTab} tab - The tab of the case.
 * @param {string} attributeRef - The new attribute ref.
 * @param {string} value - The new value.
 */
function moveCase(tab: CaseTab, attributeRef: string, value: string): void {
  const override: AppearanceOverride = variants.value[tab.variantIndex]?.values[tab.value] ?? {};
  let list: AppearanceVariant[];

  if (attributeRef === tab.attributeRef) {
    // Renamed in place, so the tab keeps its position
    list = variants.value.map((variant, index) =>
      index === tab.variantIndex
        ? {
            ...variant,
            values: Object.fromEntries(
              Object.entries(variant.values).map(([key, entry]) => [key === tab.value ? value : key, entry]),
            ),
          }
        : variant,
    );
  } else {
    list = withOverride(variants.value, tab.variantIndex, tab.value, undefined);
    const index: number = list.findIndex((variant) => variant.property === attributeRef);

    if (index === -1) {
      list = [...list, { property: attributeRef, values: { [value]: override } }];
    } else {
      list = withOverride(list, index, value, override);
    }
  }

  emit("update:variants", list.length > 0 ? list : undefined);
  selected.value = { attributeRef, value };
}

/** Chooses the attribute in the form; the value is kept if it fits the attribute */
function onNewAttribute(attributeRef: string | undefined): void {
  const options: string[] | undefined = attributeOf(attributeRef)?.options;

  newAttributeRef.value = attributeRef;

  if (options && !options.includes(newValue.value)) {
    newValue.value = "";
  }
}

/** Opens the form to add a tab, with the attribute that has tabs already chosen */
function openAddPopover(event: Event): void {
  editedCase.value = undefined;
  newAttributeRef.value = styledAttributeRefs.value.size === 1 ? [...styledAttributeRefs.value][0] : undefined;
  newValue.value = "";
  popover.value?.show(event);
}

/** Opens the form to change the attribute and value of a tab */
function openEditPopover(tab: CaseTab, event: Event): void {
  editedCase.value = { attributeRef: tab.attributeRef, value: tab.value };
  newAttributeRef.value = tab.attributeRef;
  newValue.value = tab.value;
  popover.value?.show(event);
}

/**
 * Why a case can't apply: its attribute isn't on the shape, or the value isn't one of the attribute's options.
 *
 * @param {VariantProperty | undefined} attribute - The attribute, `undefined` if the shape doesn't have it.
 * @param {string} attributeRef - The attribute ref of the case.
 * @param {string} value - The value of the case.
 * @returns {string | undefined} The reason, `undefined` if the case can apply.
 */
function problemOf(attribute: VariantProperty | undefined, attributeRef: string, value: string): string | undefined {
  if (!attribute) {
    return `"${attributeRef}" is no attribute of this shape`;
  } else if (attribute.options && !attribute.options.includes(value)) {
    return `"${value}" is not an option of the attribute`;
  } else {
    return undefined;
  }
}

/** Removes the case of a tab and selects the default tab; a variant without values is removed with it */
function removeCase(tab: CaseTab): void {
  setOverride(tab.variantIndex, tab.value, undefined);
  selected.value = undefined;
}

function setCaseHighlight(highlight: HighlightTextStyle | undefined): void {
  if (selectedTab.value) {
    setOverride(
      selectedTab.value.variantIndex,
      selectedTab.value.value,
      withKey(selectedOverride.value ?? {}, "highlight", highlight) ?? {},
    );
  }
}

function setCaseMarker(marker: MarkerStyle | undefined): void {
  if (selectedTab.value) {
    setOverride(
      selectedTab.value.variantIndex,
      selectedTab.value.value,
      withKey(selectedOverride.value ?? {}, "marker", marker) ?? {},
    );
  }
}

/** Sets the override of one value of a variant, see `withOverride` */
function setOverride(index: number, value: string, override: AppearanceOverride | undefined): void {
  const list: AppearanceVariant[] = withOverride(variants.value, index, value, override);

  emit("update:variants", list.length > 0 ? list : undefined);
}

/** Adds the case, or moves the edited one */
function submitPopover(): void {
  const attributeRef: string | undefined = newAttributeRef.value;
  const value: string = newValue.value.trim();
  const tab: CaseTab | undefined = caseTabs.value.find(
    (caseTab) => caseTab.attributeRef === editedCase.value?.attributeRef && caseTab.value === editedCase.value.value,
  );

  if (!attributeRef || submitBlockedReason.value) {
    return;
  }

  if (!editedCase.value) {
    addCase(attributeRef, value);
  } else if (tab) {
    moveCase(tab, attributeRef, value);
  }

  popover.value?.hide();
}

/**
 * The variants with the override of one value of a variant set. A variant without values is removed.
 *
 * @param {AppearanceVariant[]} variantList - The variants.
 * @param {number} index - The index of the variant.
 * @param {string} value - The attribute value.
 * @param {AppearanceOverride | undefined} override - The override, `undefined` to remove the value.
 * @returns {AppearanceVariant[]} The changed copy.
 */
function withOverride(
  variantList: AppearanceVariant[],
  index: number,
  value: string,
  override: AppearanceOverride | undefined,
): AppearanceVariant[] {
  const list: AppearanceVariant[] = [...variantList];
  const variant: AppearanceVariant | undefined = list[index];

  if (!variant) {
    return list;
  }

  const values: Record<string, AppearanceOverride> = { ...variant.values };

  if (override) {
    values[value] = override;
  } else {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The values are a record keyed by attribute value
    delete values[value];
  }

  if (Object.keys(values).length > 0) {
    list[index] = { ...variant, values };
  } else {
    list.splice(index, 1);
  }

  return list;
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-col gap-1">
      <!-- Tabs after the W3C APG tabs pattern -->
      <div role="tablist" aria-label="Styling cases" class="flex flex-wrap items-center border-b border-slate-200">
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ selected: isSelected(undefined) }"
          :aria-selected="isSelected(undefined)"
          :aria-controls="panelId"
          @click="selected = undefined"
        >
          Default
        </button>
        <button
          v-for="tab in caseTabs"
          :key="`${tab.variantIndex}:${tab.value}`"
          type="button"
          role="tab"
          class="tab"
          :class="{ selected: isSelected(tab) }"
          :aria-selected="isSelected(tab)"
          :aria-controls="panelId"
          :title="tab.problem"
          @click="selected = { attributeRef: tab.attributeRef, value: tab.value }"
        >
          <i v-if="tab.problem" class="icon-triangle-alert text-amber-600" />{{ tab.label }}
        </button>
        <Button
          icon="icon-plus"
          text
          size="small"
          aria-label="Style annotations with a certain attribute value"
          title="Style annotations with a certain attribute value"
          :disabled="properties.length === 0"
          @click="openAddPopover"
        />
        <TermHint term="variants" />
      </div>
    </div>

    <!-- The settings of the selected tab next to the preview, which stays in view while they scroll; stacked when narrow -->
    <div :id="panelId" role="tabpanel" class="grid grid-cols-1 gap-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)]">
      <div class="flex flex-col gap-2 min-w-0">
        <template v-if="selectedTab">
          <div class="flex items-center gap-1 text-sm text-slate-600">
            <span>
              When <strong>{{ attributeOf(selectedTab.attributeRef)?.name ?? selectedTab.attributeRef }}</strong> is
              <strong>{{ selectedTab.value }}</strong>
            </span>
            <Button
              icon="icon-pencil"
              severity="secondary"
              text
              size="small"
              aria-label="Edit"
              title="Edit"
              @click="openEditPopover(selectedTab, $event)"
            />
            <Button
              icon="icon-trash-2"
              severity="danger"
              text
              size="small"
              aria-label="Delete"
              title="Delete"
              @click="removeCase(selectedTab)"
            />
          </div>
          <small v-if="selectedTab.problem" class="text-amber-700">{{ selectedTab.problem }}, the tab doesn't apply.</small>
          <HighlightStyleInput
            v-if="extent === 'range'"
            :key="`highlight:${selectedTab.variantIndex}:${selectedTab.value}`"
            :model-value="selectedOverride?.highlight"
            @update:model-value="setCaseHighlight"
          />
          <MarkerInput
            v-else
            :key="`marker:${selectedTab.variantIndex}:${selectedTab.value}`"
            :model-value="selectedOverride?.marker"
            :properties="properties"
            @update:model-value="setCaseMarker"
          />
        </template>
        <template v-else>
          <HighlightStyleInput
            v-if="extent === 'range'"
            :model-value="appearance?.highlight"
            @update:model-value="emit('update:highlight', $event)"
          />
          <MarkerInput
            v-else
            :model-value="appearance?.marker"
            :properties="properties"
            @update:model-value="emit('update:marker', $event)"
          />
        </template>
      </div>
      <div class="self-start @2xl:sticky" :style="{ top: STICKY_BELOW_SECTION_HEADING }">
        <slot name="preview" />
      </div>
    </div>

    <Popover ref="popover">
      <form class="flex flex-col gap-2 w-64" @submit.prevent="submitPopover">
        <Select
          aria-label="Attribute"
          :model-value="newAttributeRef"
          :options="attributeOptions"
          option-label="name"
          option-value="attributeRef"
          option-disabled="disabled"
          placeholder="Attribute"
          size="small"
          append-to="self"
          @update:model-value="onNewAttribute"
        />
        <Select
          v-if="newAttribute?.options"
          v-model="newValue"
          aria-label="Value"
          :options="valueOptions"
          option-label="value"
          option-value="value"
          option-disabled="disabled"
          placeholder="Value"
          size="small"
          append-to="self"
        />
        <InputText v-else v-model="newValue" aria-label="Value" placeholder="Value" size="small" :disabled="!newAttribute" />
        <Button
          type="submit"
          :label="editedCase ? 'Change' : 'Add'"
          size="small"
          class="self-end"
          :disabled="submitBlockedReason !== undefined"
          :title="submitBlockedReason ?? ''"
        />
      </form>
    </Popover>
  </div>
</template>

<style scoped>
.tab {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  margin-bottom: -1px;
  padding: 0.375rem 0.75rem;
  border-bottom: 2px solid transparent;
  font-size: 0.875rem;
  color: var(--p-text-muted-color);
  cursor: pointer;

  &:hover {
    color: var(--p-text-color);
  }

  &.selected {
    border-bottom-color: var(--p-primary-color);
    color: var(--p-text-color);
    font-weight: 500;
  }
}
</style>
