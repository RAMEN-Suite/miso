<script setup lang="ts">
import { computed } from "vue";
import Breadcrumb from "primevue/breadcrumb";
import { HierarchyPath, IconSpec } from "../models/types";
import { MenuItem } from "primevue/menuitem";
import { ellipsize } from "../utils/helper/helper";
import { resolveNodeIcon } from "../config/icons";
import { useConfigStore } from "../store/config";
import { getBaseNodeLabel, getTypeLabelText } from "../utils/helper/modelHelper";
import HierarchyCrumb from "./HierarchyCrumb.vue";
import { HierarchyMoveTarget } from "../utils/helper/hierarchyMove";
import { useHierarchyStore } from "../store/hierarchy";

/**
 * Extends the PrimeVue `MenuItem` interface to allow for more flexible icon specifications.
 *
 * `icon` is either a plain icon class (`"icon-home"`) for icons chosen in code, or an {@link IconSpec}
 * for node icons, which can come from project configuration.
 */
interface BreadcrumbMenuItem extends Omit<MenuItem, "icon"> {
  icon?: string | IconSpec;
  color?: string;
}

const props = defineProps<{
  home?: BreadcrumbMenuItem;
  path: HierarchyPath;
  /** Whether hierarchy items can be dropped onto the crumbs to move or link them there (Hierarchy view only) */
  acceptsDrops?: boolean;
}>();

const emit = defineEmits(["itemClicked", "homeClicked"]);

const { getModelContext } = useConfigStore();
const { root } = useHierarchyStore();

const LABEL_MAX_LENGTH: number = 30;

const home = computed<BreadcrumbMenuItem>(() => ({
  icon: "icon-home",
  ...(props.home && { ...props.home }),
  command: () => emit("homeClicked"),
}));

const breadcrumbItems = computed<BreadcrumbMenuItem[]>(() =>
  props.path.map((item, index) => {
    const isContent: boolean = getBaseNodeLabel(getModelContext(), item) === "Content";
    const itemLabel: string = isContent
      ? getTypeLabelText(getModelContext(), item)
      : ((item.properties as { label?: string }).label ?? "");
    const shortened: string = ellipsize(itemLabel, LABEL_MAX_LENGTH);

    return {
      index,
      label: shortened,
      icon: resolveNodeIcon(item),
      title: itemLabel,
      command: () => emit("itemClicked", { index, uuid: item.properties.uuid }),
    };
  }),
);

/**
 * A crumb as a drop target, the same as its item in the columns. Home is the top level, only for the database root.
 *
 * @param {number | undefined} index - The index of the crumb's path item, `undefined` for home.
 * @returns {HierarchyMoveTarget | null} The target, `null` if the crumb is none.
 */
function getCrumbTarget(index: number | undefined): HierarchyMoveTarget | null {
  if (!props.acceptsDrops) {
    return null;
  }

  if (index === undefined) {
    return root.value.kind === "database" ? { parent: null, columnIndex: 0 } : null;
  }

  const parent = props.path[index];

  return parent ? { parent, columnIndex: index } : null;
}

/**
 * Whether a breadcrumb item keeps its full size instead of shrinking when space runs out.
 * This applies to the home item (the only item without an `index`) and the current (last) item (= the leaf).
 *
 * @param {MenuItem} item - The breadcrumb item to check.
 * @returns {boolean} `true` if the item must not shrink, `false` otherwise.
 */
function isFixedSizeItem(item: MenuItem): boolean {
  return item.index === undefined || item.index === props.path.length - 1;
}
</script>

<template>
  <div class="breadcrumbs-section p-1 min-w-0 max-w-full">
    <Breadcrumb
      :home="home as MenuItem"
      :model="breadcrumbItems as MenuItem[]"
      :pt="{
        root: {
          style: {
            padding: 0,
          },
        },
        list: {
          class: 'min-h-6',
        },
        item: ({ context }) => ({
          title: context.item.title,
          class: [isFixedSizeItem(context.item) ? 'shrink-0' : 'min-w-0'],
        }),
        itemLink: ({ context }) => {
          return {
            class: ['gap-2', 'min-w-0', 'max-w-full'],
            style: context.item.color ? { color: context.item.color } : undefined,
          };
        },
        separator: {
          class: 'shrink-0',
        },
      }"
    >
      <template #item="{ item, label, props: itemProps }">
        <HierarchyCrumb
          :icon="(item as BreadcrumbMenuItem).icon"
          :label="typeof label === 'string' ? label : undefined"
          :link-props="itemProps.action"
          :get-target="() => getCrumbTarget(item.index)"
        />
      </template>
      <template #separator>
        <i class="icon-chevron-right" aria-hidden="true"></i>
      </template>
    </Breadcrumb>
  </div>
</template>
