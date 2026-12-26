<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { navigation } from './navigation';
</script>

<template>
  <div class="shell">
    <aside>
      <div class="brand">
        <span class="mark">
          <svg width="17" height="17" viewBox="0 0 460 460" aria-hidden="true">
            <path
              fill="#fff"
              d="M231.2 0.5C247 45 204 94 32 107Q29.5 107 29 110C4 229 31 325 136 371C185 391 160 424 135 455.5Q133 458 136.5 460H323.5Q327 458 325 455.5C300 424 275 391 324 371C427 325 456 229 431 108.5Q430.5 105.5 428 105.5H308Q305.5 105.5 306.5 108C332 180 308 208 249 237C200 261 171 298 196.5 357.5C147 332 115 287 115 240C115 191 146 161 186 132C266 75 266 25 231.2 0.5Z"
            />
          </svg>
        </span>
        <b>Goblet of Fire</b>
      </div>
      <nav aria-label="Main">
        <template v-for="group in navigation" :key="group.label ?? ''">
          <div v-if="group.label" class="group">{{ group.label }}</div>
          <template v-for="item in group.items" :key="item.label">
            <RouterLink v-if="item.to" class="item" :to="item.to">
              <component :is="item.icon" :size="15" :stroke-width="1.9" aria-hidden="true" />
              {{ item.label }}
            </RouterLink>
            <span v-else class="item unavailable" aria-disabled="true" title="Not available yet">
              <component :is="item.icon" :size="15" :stroke-width="1.9" aria-hidden="true" />
              {{ item.label }}
            </span>
          </template>
        </template>
      </nav>
    </aside>
    <main><slot /></main>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  min-height: 100vh;
}

aside {
  position: sticky;
  top: 0;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  width: 216px;
  height: 100vh;
  padding: 10px 8px;
  overflow-y: auto;
  color: #ffffff;
  background: var(--side);
}

aside :focus-visible {
  outline-color: #ffffff;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 40px;
  padding: 4px 8px;
}

.brand b {
  font-weight: 600;
}

.mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: var(--brand);
}

nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.group {
  padding: 12px 8px 3px;
  color: #a9a7c8;
  font-weight: 500;
}

.item {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 30px;
  padding: 0 8px;
  border-radius: 6px;
  color: var(--side-text);
  font-weight: 500;
  white-space: nowrap;
}

.item svg {
  flex: none;
}

a.item:hover {
  color: #ffffff;
  background: var(--side-hover);
}

.item[aria-current] {
  color: #ffffff;
  font-weight: 600;
  background: var(--side-current);
}

.item[aria-current] svg {
  color: var(--side-current-icon);
}

.unavailable {
  color: var(--side-muted);
  cursor: default;
}

main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  padding: 18px 24px 28px;
}

@media (max-width: 860px) {
  .shell {
    flex-direction: column;
  }

  aside {
    position: static;
    width: auto;
    height: auto;
    padding: 6px 10px;
  }

  nav {
    flex-direction: row;
    gap: 4px;
    overflow-x: auto;
  }

  .item {
    min-height: 44px;
  }

  .group {
    display: none;
  }

  main {
    padding: 14px 16px 24px;
  }
}
</style>
