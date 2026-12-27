import type { Permission } from '@goblet/api/permissions';
import {
  Bot,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  FlaskConical,
  History,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Plug,
  Server,
  Settings,
  SlidersHorizontal,
  Users,
} from '@lucide/vue';
import type { Component } from 'vue';

interface NavigationItem {
  label: string;
  icon: Component;
  /** The screen's address. An item without one is shown as not available until its screen exists. */
  to?: string;
  /** The address is within the project the person is in. */
  inProject?: true;
  /** What the person needs to open it. */
  permission?: Permission;
}

interface NavigationGroup {
  label?: string;
  items: NavigationItem[];
}

export const navigation: NavigationGroup[] = [
  { items: [{ label: 'Dashboard', icon: LayoutDashboard }] },
  {
    label: 'Evaluation',
    items: [
      {
        label: 'Experiments',
        icon: FlaskConical,
        to: '/experiments',
        inProject: true,
        permission: 'experiment.view',
      },
      { label: 'Change history', icon: History },
    ],
  },
  {
    label: 'Build',
    items: [
      {
        label: 'Configs',
        icon: SlidersHorizontal,
        to: '/configs',
        inProject: true,
        permission: 'config.view',
      },
      { label: 'Agent profiles', icon: Bot },
      { label: 'Chat and API', icon: MessageSquare },
    ],
  },
  {
    label: 'Test content',
    items: [
      {
        label: 'Tasks',
        icon: ListChecks,
        to: '/tasks',
        inProject: true,
        permission: 'task.view',
      },
      { label: 'Rubrics', icon: ClipboardList },
      { label: 'Reviews', icon: ClipboardCheck },
    ],
  },
  {
    label: 'Platform',
    items: [
      { label: 'Models', icon: Cpu },
      { label: 'Harness adapters', icon: Plug },
      { label: 'People', icon: Users },
      {
        label: 'Project settings',
        icon: Settings,
        to: '/settings',
        inProject: true,
        permission: 'limits.configure',
      },
      { label: 'Setup', icon: Server, to: '/setup', permission: 'status.view' },
    ],
  },
];
