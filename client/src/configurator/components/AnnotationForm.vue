<script setup lang="ts">
import { computed } from "vue";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import SelectButton from "primevue/selectbutton";
import {
  ANNOTATION_EXTENT_DESCRIPTIONS,
  ANNOTATION_EXTENTS,
  findShape,
  getContentCarrierRefs,
  getContentMedium,
  getNativeTypeConfig,
  getShapesForNode,
  IconView,
  shapeRefOf,
  textAppearanceOf,
  type AnnotationExtent,
  type ConfigFinding,
  type ConfigMapping,
  type ContentMedium,
  type IconSpecInput,
  type ModelAnnotationShape,
  type SystemAttribute,
  type TextAnnotationAppearance,
} from "../external";
import { useConfigDraft } from "../state/useConfigDraft";
import { attributeRowsOf, variantPropertiesOf, type AttributeRow, type VariantProperty } from "../utils/attributes";
import {
  editAnnotationEntry,
  setSystemAttribute,
  setTextAppearance,
  setTextSettings,
  styleKindsOf,
  withKey,
  type AnnotationEntry,
} from "../utils/configUpdate";
import { shapeIconOf } from "../utils/elementIcons";
import { useTimedHighlight } from "../state/useTimedHighlight";
import { isShownAtField, type FindingField } from "../utils/findingFields";
import { STICKY_BELOW_SECTION_HEADING } from "../utils/formLayout";
import { NOT_CONFIGURED_HINT } from "../utils/glossary";
import { MEDIUM_ICONS } from "../utils/media";
import { EMPTY_ENTRY_PT, withEmptySuggestion } from "../utils/selectEntries";
import AttributeTable from "./AttributeTable.vue";
import CopyButton from "./CopyButton.vue";
import ElementLink from "./ElementLink.vue";
import FormHeader from "./FormHeader.vue";
import SectionHeading from "./SectionHeading.vue";
import FieldFindings from "./FieldFindings.vue";
import FindingList from "./FindingList.vue";
import HighlightStyleInput from "./HighlightStyleInput.vue";
import IconSpecInputField from "./IconSpecInput.vue";
import MarkerInput from "./MarkerInput.vue";
import TermHint from "./TermHint.vue";
import TextAnnotationPreview from "./TextAnnotationPreview.vue";
import VariantsEditor from "./VariantsEditor.vue";

const props = defineProps<{ shapeRef: string }>();

const { draft, requiredContext: ctx, findings, selection, setStylesAside, bringBackStyles } = useConfigDraft();

/** Typed against the schema's values, so a new extent needs a description */
const EXTENT_DESCRIPTIONS: Record<AnnotationExtent, string> = ANNOTATION_EXTENT_DESCRIPTIONS;

const shape = computed<ModelAnnotationShape | undefined>(() => findShape(ctx.value, props.shapeRef));

const entry = computed<AnnotationEntry | undefined>(() => draft.value?.elements.annotations[props.shapeRef]);

/** The mapping to a native type of the editor, which brings its own extent, group and icon */
const mapping = computed<ConfigMapping | undefined>(() =>
  draft.value?.editors.text.mappings.find((candidate) => candidate.shape === props.shapeRef),
);

/** The shape's icon, the native type's when it is mapped */
const icon = computed<IconSpecInput | undefined>(() => shapeIconOf(ctx.value, props.shapeRef));

/** Whether a node may carry the shape */
function carries(nodeRef: string): boolean {
  return getShapesForNode(ctx.value, nodeRef).some((candidate) => shapeRefOf(candidate) === props.shapeRef);
}

/** A node that may carry the shape */
interface Carrier {
  ref: string;
  name: string;
}

/** The nodes that may carry the shape */
const carriers = computed<Carrier[]>(() =>
  ctx.value.config.model.classifiers
    .filter((classifier) => classifier.kind === "Node" && carries(`${classifier.modelId}:${classifier.id}`))
    .map((node) => ({ ref: `${node.modelId}:${node.id}`, name: node.name })),
);

/**
 * The Content types that may carry the shape, by their medium (from the draft, along the lineage). Types without a
 * medium (RAMEN's Content node, or a refinement the config check reports) are left out.
 */
const contentCarriersByMedium = computed<Map<ContentMedium, Carrier[]>>(() => {
  const byMedium = new Map<ContentMedium, Carrier[]>();

  for (const ref of getContentCarrierRefs(ctx.value).filter(carries)) {
    const medium: ContentMedium | undefined = getContentMedium(ctx.value, ref);

    if (medium) {
      byMedium.set(medium, [...(byMedium.get(medium) ?? []), { ref, name: ctx.value.model.getNode(ref)?.name ?? ref }]);
    }
  }

  return byMedium;
});

const textCarriers = computed<Carrier[]>(() => contentCarriersByMedium.value.get("text") ?? []);
const imageCarriers = computed<Carrier[]>(() => contentCarriersByMedium.value.get("image") ?? []);

const extent = computed<AnnotationExtent>(() => {
  const nativeExtent: AnnotationExtent | undefined = mapping.value ? getNativeTypeConfig(mapping.value.native).extent : undefined;

  return nativeExtent ?? entry.value?.editors?.text?.extent ?? "range";
});

/** The text appearance of the entry (highlight or marker, variants) */
const textAppearance = computed<TextAnnotationAppearance | undefined>(() => textAppearanceOf(entry.value?.editors?.text));

/** The groups of all entries, as suggestions */
const groupOptions = computed<string[]>(() =>
  [...new Set(Object.values(draft.value?.elements.annotations ?? {}).flatMap((e) => (e.group ? [e.group] : [])))].sort(),
);

const properties = computed<VariantProperty[]>(() => (shape.value ? variantPropertiesOf(ctx.value, shape.value) : []));

const ownFindings = computed<ConfigFinding[]>(() => findings.value.filter((finding) => finding.ref === props.shapeRef));

/** The controls the form shows now, which can show findings */
const shownFields = computed<Set<FindingField>>(() => {
  const fields = new Set<FindingField>(["attributes", "shortcut"]);

  if (textCarriers.value.length > 0) {
    fields.add("group").add("extent");

    if (!mapping.value && extent.value !== "blocks") {
      fields.add("styling").add("variants");
    }
  }

  return fields;
});

/** The findings of the list on top: the ones no control shows */
const topFindings = computed<ConfigFinding[]>(() =>
  ownFindings.value.filter((finding) => !isShownAtField(finding, shownFields.value)),
);

/** The finding selected in the findings panel, highlighted for a moment */
const highlightedFinding = useTimedHighlight(() => (selection.value.kind === "annotation" ? selection.value.focus : undefined));

const flaggedAttributeRefs = computed<Set<string>>(
  () => new Set(ownFindings.value.flatMap((finding) => (finding.attributeRef ? [finding.attributeRef] : []))),
);

const attributeRows = computed<AttributeRow[]>(() => (shape.value ? attributeRowsOf(ctx.value, shape.value) : []));

function edit(change: (target: AnnotationEntry) => void): void {
  if (draft.value && shape.value) {
    editAnnotationEntry(draft.value, props.shapeRef, shape.value.type, change);
  }
}

function setGroup(group: string | null | undefined): void {
  edit((target) => {
    const trimmed: string | undefined = group?.trim();

    target.group = trimmed === "" ? undefined : trimmed;
  });
}

function setShortcut(shortcut: string | undefined): void {
  edit((target) => {
    target.controls = withKey(target.controls, "shortcut", shortcut?.trim());
  });
}

/**
 * Sets the extent. The styles of the current extent are set aside (the schema allows each extent only its own kind)
 * and the ones set aside for the new extent come back, so switching back and forth loses nothing.
 *
 * @param {AnnotationExtent | null | undefined} value - The extent, empty for the default (range).
 */
function setExtent(value: AnnotationExtent | null | undefined): void {
  edit((target) => {
    for (const kind of styleKindsOf(target.editors?.text?.extent ?? "range")) {
      setStylesAside(props.shapeRef, target, kind);
    }

    setTextSettings(target, value ?? undefined, textAppearanceOf(target.editors?.text));

    for (const kind of styleKindsOf(value ?? "range")) {
      bringBackStyles(props.shapeRef, target, kind);
    }
  });
}

function setIcon(icon: IconSpecInput | undefined): void {
  edit((target) => {
    target.appearance = withKey(target.appearance, "icon", icon);
  });
}

/**
 * Maps an attribute to a system attribute, or removes the mapping (see `setSystemAttribute`).
 *
 * @param {AttributeRow} row - The attribute.
 * @param {SystemAttribute | undefined} system - The system attribute, `undefined` to remove the mapping.
 */
function setSystem(row: AttributeRow, system: SystemAttribute | undefined): void {
  edit((target) => {
    setSystemAttribute(target, row.attributeRef, row.name, system);
  });
}

function setTextStyle<K extends keyof TextAnnotationAppearance>(key: K, value: TextAnnotationAppearance[K] | undefined): void {
  edit((target) => {
    setTextAppearance(target, withKey(textAppearanceOf(target.editors?.text), key, value));
  });
}
</script>

<template>
  <div v-if="shape" class="flex flex-col gap-6">
    <FormHeader>
      <h2 class="text-xl font-semibold flex items-center gap-2">
        <IconView v-if="icon" :spec="icon" :size="20" class="text-slate-500" />{{ shape.type }}
        <i
          v-if="!entry"
          class="icon-circle-dashed text-base text-slate-400"
          role="img"
          :aria-label="NOT_CONFIGURED_HINT"
          :title="NOT_CONFIGURED_HINT"
        />
      </h2>
      <p class="text-sm text-slate-500">
        Annotation shape on
        <template v-for="(carrier, index) in carriers" :key="carrier.ref">
          <ElementLink :to="{ kind: 'classifier', ref: carrier.ref }">{{ carrier.name }}</ElementLink>{{
            index < carriers.length - 1 ? ", " : ""
          }}
        </template>
        <template v-if="carriers.length === 0">no node</template>
        · <code class="text-xs">{{ shapeRef }}</code> <CopyButton :text="shapeRef" />
      </p>
    </FormHeader>

    <div
      v-if="mapping"
      class="flex items-center gap-2 rounded px-3 py-2 border-l-4 border-blue-500 bg-blue-50 text-sm text-blue-900"
    >
      <i class="icon-info shrink-0" />
      <span class="flex-1">
        Mapped to the native type
        <ElementLink :to="{ kind: 'textEditor', focus: shapeRef }"
          ><code>{{ mapping.native }}</code></ElementLink
        >: extent, group and icon come from it.
      </span>
      <TermHint term="native" />
    </div>

    <FindingList :findings="topFindings" :highlighted="highlightedFinding" with-path />

    <section class="flex flex-col gap-2">
      <SectionHeading class="font-medium">Attributes</SectionHeading>
      <AttributeTable :rows="attributeRows" :flagged-refs="flaggedAttributeRefs" @update:system="setSystem" />
      <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="attributes" />
    </section>

    <!-- A mapped shape shows the icon of its native type -->
    <section v-if="!mapping" class="flex flex-col gap-2">
      <SectionHeading class="font-medium gap-1.5">Icon <TermHint term="icon" /></SectionHeading>
      <IconSpecInputField :model-value="entry?.appearance?.icon" @update:model-value="setIcon" />
    </section>

    <!-- For every editor, so above the settings per medium -->
    <section class="flex flex-col gap-2">
      <SectionHeading class="font-medium gap-1.5">Shortcut <TermHint term="shortcut" /></SectionHeading>
      <InputText
        aria-label="Shortcut"
        :model-value="entry?.controls?.shortcut ?? ''"
        size="small"
        class="max-w-xs"
        placeholder="e.g. Mod-Shift-e"
        @update:model-value="setShortcut"
      />
      <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="shortcut" />
    </section>

    <!-- Text Content: the text editor's settings, styling and preview -->
    <div v-if="textCarriers.length > 0" class="flex flex-col gap-4 rounded border border-slate-200 p-4">
      <SectionHeading class="font-semibold gap-2"><i :class="MEDIUM_ICONS.text" class="text-slate-500" />Text</SectionHeading>

      <section class="flex flex-col gap-2">
        <div class="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-2 items-center">
          <!-- eslint-disable vuejs-accessibility/label-has-for -- Eslint config does not recognize PrimeVue's components; the controls have an aria-label -->
          <label class="text-sm text-slate-600 flex items-center gap-1.5">Group <TermHint term="group" /></label>
          <div class="flex flex-col gap-1">
            <Select
              aria-label="Group"
              :model-value="mapping ? undefined : entry?.group"
              :options="withEmptySuggestion(groupOptions)"
              :pt="EMPTY_ENTRY_PT"
              :disabled="!!mapping"
              editable
              size="small"
              :placeholder="mapping || extent === 'blocks' ? 'Document tab' : 'other'"
              @update:model-value="setGroup"
            />
            <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="group" />
          </div>

          <label class="text-sm text-slate-600 flex items-center gap-1.5 self-start pt-1.5">
            Extent <TermHint term="extent" />
          </label>
          <div class="flex flex-col gap-1">
            <SelectButton
              :model-value="mapping ? extent : entry?.editors?.text?.extent"
              aria-label="Extent"
              :options="ANNOTATION_EXTENTS"
              :disabled="!!mapping"
              size="small"
              class="self-start"
              @update:model-value="setExtent"
            >
              <template #option="{ option }">
                <span :title="EXTENT_DESCRIPTIONS[option as AnnotationExtent]">{{ option }}</span>
              </template>
            </SelectButton>
            <small class="text-slate-500">{{ EXTENT_DESCRIPTIONS[extent] }}</small>
            <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="extent" />
          </div>
          <!-- eslint-enable vuejs-accessibility/label-has-for -->
        </div>
      </section>

      <!-- Mapped shapes are document structure: no styling, nothing to preview -->
      <section v-if="!mapping" class="flex flex-col gap-2 @container">
        <!-- Styling and variants next to the preview, which stays in view while they scroll; stacked when narrow -->
        <div class="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
          <div v-if="extent !== 'blocks'" class="flex flex-col gap-4 min-w-0">
            <div class="flex flex-col gap-2">
              <h4 class="font-medium flex items-center gap-1.5">
                {{ extent === "range" ? "Highlight" : "Marker" }}
                <TermHint :term="extent === 'range' ? 'highlight' : 'marker'" />
              </h4>
              <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="styling" />
              <HighlightStyleInput
                v-if="extent === 'range'"
                :model-value="textAppearance?.highlight"
                @update:model-value="setTextStyle('highlight', $event)"
              />
              <MarkerInput
                v-else
                :model-value="textAppearance?.marker"
                :properties="properties"
                @update:model-value="setTextStyle('marker', $event)"
              />
            </div>

            <div class="flex flex-col gap-2">
              <h4 class="font-medium flex items-center gap-1.5">Variants <TermHint term="variants" /></h4>
              <FieldFindings :findings="ownFindings" :highlighted="highlightedFinding" field="variants" />
              <VariantsEditor
                :model-value="textAppearance?.variants"
                :properties="properties"
                :extent="extent"
                @update:model-value="setTextStyle('variants', $event)"
              />
            </div>
          </div>

          <div
            class="flex flex-col gap-2 self-start @3xl:sticky"
            :class="{ '@3xl:col-span-2': extent === 'blocks' }"
            :style="{ top: STICKY_BELOW_SECTION_HEADING }"
          >
            <h4 class="font-medium">Preview</h4>
            <TextAnnotationPreview :shape="shape" :settings="entry?.editors?.text" />
          </div>
        </div>
      </section>
    </div>

    <!-- Image Content: no image editor yet, so nothing to configure or preview -->
    <section v-if="imageCarriers.length > 0" class="flex flex-col gap-2 rounded border border-slate-200 p-4">
      <SectionHeading class="font-semibold gap-2"><i :class="MEDIUM_ICONS.image" class="text-slate-500" />Image</SectionHeading>
      <p class="text-sm text-slate-500">Settings and a preview for image annotations come with the image editor.</p>
    </section>
  </div>
  <p v-else class="text-slate-500">The model has no annotation shape {{ shapeRef }}.</p>
</template>
