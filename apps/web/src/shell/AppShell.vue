<script setup lang="ts">
import AppNote from '../ui/AppNote.vue';
import { ChevronDown, LogOut } from '@lucide/vue';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { roles } from '../access/answers';
import { holds, projectHome, signOut, useProject, useSession } from '../access/session';
import { reasonOf } from '../api/call-api';
import BrandMark from '../BrandMark.vue';
import PersonName from '../ui/PersonName.vue';
import { navigation } from './navigation';

const session = useSession();
const project = useProject();
const route = useRoute();
const router = useRouter();
const signOutFailed = ref<string>();

const role = computed(() =>
  session.value?.roles
    .map((name) => roles[name] ?? session.value?.customRoleNames?.[name] ?? 'Custom role')
    .join(', '),
);

/** A screen the person may not open is not offered. */
const groups = computed(() =>
  navigation
    .map((group) => ({
      ...group,
      items: group.items
        .filter(
          ({ permission, inProject }) =>
            (!inProject || project.value !== undefined) &&
            // A reviewer can open the list even though individual tasks exclude their own.
            (holds(session.value, permission, project.value?.id) ||
              (permission === 'limits.configure' && !!project.value?.permissions['item.archive']) ||
              (permission === 'task.review' &&
                [session.value?.permissions, project.value?.permissions].some(
                  (grants) => grants?.[permission] === 'not-own',
                ))),
        )
        .map(({ to, inProject, covers, ...item }) => ({
          ...item,
          label:
            item.permission === 'limits.configure' && !holds(session.value, 'limits.configure')
              ? 'Archive and cleanup'
              : item.label,
          covers: (covers ?? []).map((path) =>
            inProject ? `/projects/${project.value?.id ?? ''}${path}` : path,
          ),
          to: to && inProject ? `/projects/${project.value?.id ?? ''}${to}` : to,
        })),
    }))
    .filter((group) => group.items.length > 0),
);

/** A page below a screen in the address belongs to that screen. */
function isOpen(to: string): boolean {
  return route.path === to || route.path.startsWith(`${to}/`);
}

/** The screen the person is in, which a page may name itself. A reviewer's own Reviews comes before Tasks, which only covers them. */
const current = computed(() => {
  const items = groups.value.flatMap((group) => group.items);
  const { screen } = route.meta;
  return (
    (screen && items.find(({ to }) => to?.endsWith(screen))) ||
    (items.find(({ to }) => to && isOpen(to)) ?? items.find(({ covers }) => covers.some(isOpen)))
  )?.label;
});

// On a phone the screens are one row that scrolls, so the open one is brought into it.
const menu = useTemplateRef<HTMLElement>('menu');
watch(
  () => [route.path, groups.value.length],
  async () => {
    await nextTick();
    menu.value
      ?.querySelector('[aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
  { immediate: true },
);

const content = useTemplateRef<HTMLElement>('content');

async function switchProject(event: Event): Promise<void> {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const id = event.target.value;
  if (!session.value?.projects.some((project) => project.id === id)) return;
  // Return to the section list without carrying over a detail id or filter.
  const section = navigation
    .flatMap((group) => group.items)
    .find(
      (item) =>
        item.inProject &&
        item.to &&
        isOpen(`/projects/${project.value?.id ?? ''}${item.to}`) &&
        holds(session.value, item.permission, id),
    );
  await router.push(section?.to ? `/projects/${id}${section.to}` : projectHome(session.value, id));
}

async function leave(): Promise<void> {
  try {
    await signOut();
    await router.push({ name: 'sign-in' });
  } catch (error) {
    signOutFailed.value = reasonOf(error);
  }
}
</script>

<template>
  <div class="shell">
    <a class="skip" href="#content" @click.prevent="content?.focus()">Skip to content</a>
    <aside>
      <div class="brand">
        <BrandMark />
        <span class="names">
          <b>Goblet of Fire</b>
          <span v-if="session && session.projects.length > 1" class="project">
            <select aria-label="Project" :value="project?.id" @change="switchProject">
              <option v-for="entry in session.projects" :key="entry.id" :value="entry.id">
                {{ entry.name }}
              </option>
            </select>
            <ChevronDown :size="13" aria-hidden="true" />
          </span>
          <span v-else-if="project">{{ project.name }}</span>
        </span>
      </div>
      <nav ref="menu" aria-label="Main">
        <template v-for="group in groups" :key="group.label ?? ''">
          <div v-if="group.label" class="group">{{ group.label }}</div>
          <template v-for="item in group.items" :key="item.label">
            <RouterLink
              v-if="item.to"
              class="item"
              :to="item.to"
              :aria-current="item.label === current ? 'page' : undefined"
            >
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
      <p v-if="signOutFailed" class="failed" role="alert">{{ signOutFailed }}</p>
      <div v-if="session" class="me" role="group" aria-label="Account">
        <RouterLink to="/account" :aria-current="isOpen('/account') ? 'page' : undefined"
          ><span class="hidden-text">Account of </span
          ><PersonName :name="session.account.name">{{ role }}</PersonName></RouterLink
        >
        <button type="button" aria-label="Sign out" title="Sign out" @click="leave">
          <LogOut :size="15" :stroke-width="1.9" aria-hidden="true" />
        </button>
      </div>
    </aside>
    <main id="content" ref="content" tabindex="-1">
      <AppNote v-if="project?.demo && route.params.projectId" locked
        ><strong>Demo</strong> · Recorded with a real harness and the canned model.
        Read-only.</AppNote
      ><slot />
    </main>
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
  color: var(--on-solid);
  background: var(--side);
}

aside :focus-visible {
  outline-color: var(--on-solid);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 40px;
  padding: 4px 8px;
}

.names {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}

.names > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.names b {
  font-weight: 600;
}

/* A control that reads as the line under the name, as it does with one project. */
.names .project {
  display: grid;
  align-items: center;
  margin: -4px;
  overflow: visible;
}

.project > * {
  grid-area: 1 / 1;
}

.project svg {
  justify-self: end;
  margin-right: 4px;
  pointer-events: none;
}

.project select {
  width: 100%;
  min-width: 0;
  min-height: 25px;
  padding: 0 21px 0 4px;
  border: 0;
  border-radius: 4px;
  color: inherit;
  background: var(--side);
}

.project select:hover {
  color: var(--on-solid);
  background: var(--side-hover);
}

.names span {
  color: var(--side-text);
}

/* The second line of a person is muted for a white card. */
.me {
  --muted: var(--side-text);

  display: flex;
  align-items: center;
  gap: 4px;
  padding-top: 8px;
  border-top: 1px solid var(--side-current);
}

.me a {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  border-radius: 6px;
  line-height: 1.3;
}

.me a:hover {
  background: var(--side-hover);
}

.me a[aria-current] {
  background: var(--side-current);
}

.me button {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--side-text);
  background: none;
  cursor: pointer;
}

.me button:hover {
  color: var(--on-solid);
  background: var(--side-hover);
}

.failed {
  margin: 0;
  padding: 0 8px;
}

nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.group {
  padding: 12px 8px 3px;
  color: var(--side-group);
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
  color: var(--on-solid);
  background: var(--side-hover);
}

.item[aria-current] {
  color: var(--on-solid);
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

.skip {
  position: absolute;
  z-index: 1;
  top: 8px;
  left: 8px;
  padding: 6px 11px;
  border-radius: 6px;
  color: var(--text);
  background: var(--surface);
  font-weight: 500;
}

.skip:not(:focus) {
  clip-path: inset(50%);
}

main:focus {
  outline: none;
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
    flex-flow: row wrap;
    align-items: center;
    width: auto;
    height: auto;
    padding: 6px 10px;
  }

  nav {
    flex: none;
    flex-direction: row;
    order: 3;
    width: 100%;
    gap: 4px;
    overflow-x: auto;
  }

  /* A long project name is cut before the account loses its place beside it. */
  .brand {
    flex: 1 1 0;
    min-width: 0;
  }

  .item {
    min-height: 44px;
    /* The row scrolls, so it would cut off an outline around the item. */
    outline-offset: -2px;
  }

  .me {
    margin-left: auto;
    padding: 0;
    border: 0;
  }

  .me a {
    display: grid;
    align-content: center;
    min-height: 44px;
  }

  /* The initial stays; the name and roles are for a screen reader. */
  .me :deep(.text) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .me button {
    width: 44px;
    height: 44px;
  }

  .group {
    display: none;
  }

  main {
    padding: 14px 16px 24px;
  }
}

@media print {
  .shell {
    display: block;
  }

  aside,
  .skip {
    display: none;
  }

  main {
    padding: 0;
  }
}
</style>
