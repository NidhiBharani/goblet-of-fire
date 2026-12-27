<script setup lang="ts">
import { LogOut } from '@lucide/vue';
import { computed, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { holds, projectHome, signOut, useProject, useSession } from '../access/session';
import { reasonOf } from '../api/call-api';
import BrandMark from '../BrandMark.vue';
import { navigation } from './navigation';

const session = useSession();
const project = useProject();
const route = useRoute();
const router = useRouter();
const signOutFailed = ref<string>();

const roles: Record<string, string> = {
  admin: 'Admin',
  engineer: 'Engineer',
  author: 'Author',
  reviewer: 'Reviewer',
  decision_maker: 'Decision maker',
};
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
              (permission === 'task.review' &&
                [session.value?.permissions, project.value?.permissions].some(
                  (grants) => grants?.[permission] === 'not-own',
                ))),
        )
        .map(({ to, inProject, ...item }) => ({
          ...item,
          to: to && inProject ? `/projects/${project.value?.id ?? ''}${to}` : to,
        })),
    }))
    .filter((group) => group.items.length > 0),
);

/** A page below a screen in the address belongs to that screen. */
function isOpen(to: string): boolean {
  return route.path === to || route.path.startsWith(`${to}/`);
}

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
    <aside>
      <div class="brand">
        <BrandMark />
        <span class="names">
          <b>Goblet of Fire</b>
          <select
            v-if="session && session.projects.length > 1"
            aria-label="Project"
            :value="project?.id"
            @change="switchProject"
          >
            <option v-for="entry in session.projects" :key="entry.id" :value="entry.id">
              {{ entry.name }}
            </option>
          </select>
          <span v-else-if="project">{{ project.name }}</span>
        </span>
      </div>
      <nav aria-label="Main">
        <template v-for="group in groups" :key="group.label ?? ''">
          <div v-if="group.label" class="group">{{ group.label }}</div>
          <template v-for="item in group.items" :key="item.label">
            <RouterLink
              v-if="item.to"
              class="item"
              :to="item.to"
              :aria-current="isOpen(item.to) ? 'page' : undefined"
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
        <span class="avatar" aria-hidden="true">{{ session.account.name.charAt(0) }}</span>
        <span class="names">
          <RouterLink to="/account" aria-label="Account"
            ><b>{{ session.account.name }}</b> · Account</RouterLink
          >
          <span class="roles">{{ role }}</span>
        </span>
        <button type="button" aria-label="Sign out" title="Sign out" @click="leave">
          <LogOut :size="15" :stroke-width="1.9" aria-hidden="true" />
        </button>
      </div>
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

.names .roles {
  white-space: normal;
}

.names b {
  font-weight: 600;
}

.names select {
  min-width: 0;
  min-height: 24px;
  padding: 0;
  background: var(--side);
  color: var(--side-text);
  border: 0;
}

.names span {
  color: var(--side-text);
}

.me {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 8px 2px;
  border-top: 1px solid var(--side-current);
}

.avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  font-weight: 600;
  line-height: 1;
  background: var(--avatar);
}

.me button {
  display: grid;
  flex: none;
  place-items: center;
  width: 30px;
  height: 30px;
  margin-left: auto;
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

  .item {
    min-height: 44px;
  }

  .me {
    margin-left: auto;
    padding: 0;
    border: 0;
  }

  .me .names {
    max-width: 140px;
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
</style>
