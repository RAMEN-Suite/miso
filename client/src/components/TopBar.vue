<script setup lang="ts">
import { useTemplateRef } from "vue";
import Button from "primevue/button";
import Menu from "primevue/menu";
import type { MenuItem } from "primevue/menuitem";

const isDevelopment: boolean = import.meta.env.DEV;

const appsMenu = useTemplateRef<InstanceType<typeof Menu>>("appsMenu");

const appItems: MenuItem[] = [
  {
    label: "Tori",
    icon: "icon-wrench",
    url: "/api/tools/tori",
    target: "_blank",
  },
  {
    label: "Shoyu",
    icon: "icon-wrench",
    url: "/api/tools/shoyu",
    target: "_blank",
  },
];

function toggleAppsMenu(event: PointerEvent): void {
  appsMenu.value?.toggle(event);
}
</script>

<template>
  <header class="top-bar flex justify-between items-center gap-2 p-1">
    <nav class="flex items-center gap-2">
      <RouterLink to="/">
        <Button icon="icon-home" aria-label="Home" class="w-8! h-8!" title="Go to overview"></Button>
      </RouterLink>
    </nav>
    <div class="flex items-center gap-2">
      <RouterLink v-if="isDevelopment" to="/playground">
        <Button
          icon="icon-hat-glasses"
          severity="info"
          aria-label="Playground"
          title="Open the model playground"
          class="w-8! h-8!"
        />
      </RouterLink>
      <Button
        v-if="isDevelopment"
        as="a"
        href="/configurator.html"
        target="_blank"
        rel="noopener noreferrer"
        icon="icon-sliders-horizontal"
        severity="info"
        aria-label="Configurator"
        title="Open the Miso configurator"
        class="w-8! h-8!"
      />
      <Button
        as="a"
        href="/entities"
        target="_blank"
        rel="noopener"
        icon="icon-user"
        severity="secondary"
        aria-label="Entities"
        title="Open the entities in a new tab"
        class="w-8! h-8!"
      />
      <Button
        icon="icon-grip"
        severity="secondary"
        aria-label="Open apps"
        aria-haspopup="true"
        aria-controls="apps-menu"
        title="Open apps"
        class="w-8! h-8!"
        @click="toggleAppsMenu"
      />
      <Menu id="apps-menu" ref="appsMenu" :model="appItems" :popup="true" />
    </div>
  </header>
</template>

<style scoped>
.top-bar {
  flex-shrink: 0;
  /* TODO: This should be a theme variable */
  border-bottom: 1px solid var(--p-splitter-gutter-background);
}
</style>
