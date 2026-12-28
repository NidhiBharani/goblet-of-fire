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
  /** Other addresses whose pages belong to this screen, unless the person has a screen for them. */
  covers?: string[];
  /** The address is within the project the person is in. */
  inProject?: true;
  /** What the person needs to open it. */
  permission: Permission;
}

interface NavigationGroup {
  label?: string;
  items: NavigationItem[];
}

export const navigation: NavigationGroup[] = [
  {
    items: [
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        to: '/dashboard',
        permission: 'experiment.view',
        inProject: true,
      },
    ],
  },
  {
    label: 'Evaluation',
    items: [
      {
        label: 'Experiments',
        icon: FlaskConical,
        to: '/experiments',
        covers: ['/runs', '/trials', '/trial-comparison'],
        inProject: true,
        permission: 'experiment.view',
      },
      {
        label: 'Change history',
        icon: History,
        to: '/history',
        permission: 'project.view',
        inProject: true,
      },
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
      {
        label: 'Agent profiles',
        icon: Bot,
        to: '/profiles',
        permission: 'config.view',
        inProject: true,
      },
      {
        label: 'Chat and API',
        icon: MessageSquare,
        to: '/chat',
        covers: ['/chats', '/playground', '/deployments', '/api', '/agents'],
        permission: 'chat.use',
        inProject: true,
      },
    ],
  },
  {
    label: 'Test content',
    items: [
      {
        label: 'Tasks',
        icon: ListChecks,
        to: '/tasks',
        covers: ['/reviews'],
        inProject: true,
        permission: 'task.view',
      },
      {
        label: 'Rubrics',
        to: '/rubrics',
        icon: ClipboardList,
        permission: 'rubric.view',
        inProject: true,
      },
      {
        label: 'Reviews',
        to: '/reviews',
        icon: ClipboardCheck,
        permission: 'task.review',
        inProject: true,
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      {
        label: 'Models',
        icon: Cpu,
        to: '/models',
        covers: ['/judge-calibration'],
        permission: 'model.view',
      },
      { label: 'Harness adapters', icon: Plug, to: '/adapters', permission: 'adapter.view' },
      { label: 'People', icon: Users, to: '/people', inProject: true, permission: 'user.view' },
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
