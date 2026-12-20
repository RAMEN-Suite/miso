<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from "vue";
import Breadcrumb from "primevue/breadcrumb";
import { HierarchyPath, IconSpec } from "../models/types";
import { MenuItem } from "primevue/menuitem";
import { ellipsize } from "../utils/helper/helper";
import { resolveNodeIcon } from "../config/icons";
import { useConfigStore } from "../store/config";
import { getBaseNodeLabel, getTypeLabelText } from "../utils/helper/modelHelper";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { CleanupFn } from "@atlaskit/pragmatic-drag-and-drop/types";
import { getDropMode, HierarchyDropMode, isHierarchyDrag, useHierarchyDragDrop } from "../composables/useHierarchyDragDrop";
import { HierarchyMoveTarget, isSameMoveTarget } from "../utils/helper/hierarchyMove";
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

/** A crumb: the index of its path item, or `home` */
type CrumbKey = number | "home";

const props = defineProps<{
  home?: BreadcrumbMenuItem;
  path: HierarchyPath;
  /** Whether hierarchy items can be dropped onto the crumbs to move or link them there (Hierarchy view only) */
  acceptsDrops?: boolean;
}>();

const emit = defineEmits(["itemClicked", "homeClicked"]);

const { getModelContext } = useConfigStore();
const { root } = useHierarchyStore();
const { pendingMove, canDropOn, dropOn } = useHierarchyDragDrop();

const section = useTemplateRef<HTMLDivElement>("section");

/** The crumb hierarchy items are dragged over and what a drop would do, `null` if none or it doesn't accept them */
const dropCrumb = shallowRef<{ key: CrumbKey; mode: HierarchyDropMode } | null>(null);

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

// Each crumb is a drop target like the item it stands for. Found by attribute, the crumbs are rendered by the library.
watch(
  [section, () => props.acceptsDrops, breadcrumbItems],
  ([element, acceptsDrops], _, onCleanup) => {
    if (!element || !acceptsDrops) {
      return;
    }

    const cleanups: CleanupFn[] = [...element.querySelectorAll<HTMLElement>("[data-crumb]")].map((crumb) => {
      const key: CrumbKey = crumb.dataset.crumb === "home" ? "home" : Number(crumb.dataset.crumb);

      return dropTargetForElements({
        element: crumb,
        canDrop: ({ source, input }) => {
          const target: HierarchyMoveTarget | null = getCrumbTarget(key);

          return !!target && isHierarchyDrag(source.data) && canDropOn(source.data, target, getDropMode(input));
        },
        getDropEffect: ({ input }) => getDropMode(input),
        onDragEnter: ({ location }) => {
          dropCrumb.value = { key, mode: getDropMode(location.current.input) };
        },
        onDrag: ({ location }) => {
          dropCrumb.value = { key, mode: getDropMode(location.current.input) };
        },
        onDragLeave: () => {
          dropCrumb.value = null;
        },
        onDrop: ({ source, location }) => {
          dropCrumb.value = null;

          const target: HierarchyMoveTarget | null = getCrumbTarget(key);

          if (target && isHierarchyDrag(source.data)) {
            void dropOn(source.data, target, getDropMode(location.current.input));
          }
        },
      });
    });

    onCleanup(combine(...cleanups));
  },
  { flush: "post" },
);

/**
 * The classes of a crumb for a drop onto it.
 *
 * @param {CrumbKey} key - The crumb.
 * @returns {Record<string, boolean>} The classes.
 */
function getCrumbDropClasses(key: CrumbKey): Record<string, boolean> {
  const target: HierarchyMoveTarget | null = getCrumbTarget(key);
  const isTarget: boolean = dropCrumb.value?.key === key;

  return {
    "is-drop-target": isTarget,
    "is-link-target": isTarget && dropCrumb.value?.mode === "link",
    "is-saving": !!target && !!pendingMove.value && isSameMoveTarget(pendingMove.value.target, target),
  };
}

/**
 * A crumb as the target of a drop: the same target as its item in the columns. Home is the top level, but only for
 * the database root, a tag or smart view has no place in the database.
 *
 * @param {CrumbKey} key - The crumb.
 * @returns {HierarchyMoveTarget | null} The target, `null` if the crumb is none.
 */
function getCrumbTarget(key: CrumbKey): HierarchyMoveTarget | null {
  if (!props.acceptsDrops) {
    return null;
  }

  if (key === "home") {
    return root.value.kind === "database" ? { parent: null, columnIndex: 0 } : null;
  }

  const parent = props.path[key];

  return parent ? { parent, columnIndex: key } : null;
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
  <div ref="section" class="breadcrumbs-section p-1 min-w-0 max-w-full">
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
        item: ({ context }) => {
          const key: CrumbKey = context.item.index ?? 'home';

          return {
            title: context.item.title,
            class: [isFixedSizeItem(context.item) ? 'shrink-0' : 'min-w-0', 'crumb', getCrumbDropClasses(key)],
            'data-crumb': key,
          };
        },
        itemLink: ({ context }) => {
          return {
            class: ['gap-2', 'min-w-0', 'max-w-full'],
            style: context.item.color ? { color: context.item.color } : undefined,
          };
        },
        itemLabel: {
          class: 'truncate min-w-0 leading-6',
        },
        separator: {
          class: 'shrink-0',
        },
      }"
    >
      <template #itemicon="{ item }">
        <i v-if="typeof item.icon === 'string'" class="shrink-0" :class="item.icon"></i>
        <RAMENNodeIcon v-else :spec="(item as BreadcrumbMenuItem).icon" />
      </template>
      <template #separator>
        <i class="icon-chevron-right" aria-hidden="true"></i>
      </template>
    </Breadcrumb>
  </div>
</template>

<style scoped>
/* Room for the drop outline, which sits inside the crumb: the list clips anything outside */
:deep(.crumb) {
  padding: 2px 4px;
  border-radius: 4px;

  &.is-drop-target,
  &.is-saving {
    outline: 2px solid var(--p-primary-color);
    outline-offset: -2px;
    background-color: color-mix(in srgb, var(--p-primary-color) 12%, transparent);
  }

  &.is-link-target {
    outline-style: dashed;
  }

  &.is-saving {
    cursor: progress;
    animation: saving-pulse 0.8s ease-in-out infinite alternate;
  }
}

@keyframes saving-pulse {
  to {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  :deep(.crumb.is-saving) {
    animation: none;
  }
}
</style>
