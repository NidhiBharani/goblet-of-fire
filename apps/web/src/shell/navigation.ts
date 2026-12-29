import type { Permission } from '@goblet/api/permissions';
import {
  Bot,
  MessagesSquare,
  SquareTerminal,
  Send,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  FlaskConical,
  FileSearch,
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
      {
        label: 'Chat',
        icon: MessageSquare,
        to: '/chat',
        covers: ['/chats'],
        inProject: true,
        permission: 'chat.use',
      },
    ],
  },
  {
    label: 'Build',
    items: [
      {
        label: 'Model Configs',
        icon: SlidersHorizontal,
        to: '/model-configs',
        inProject: true,
        permission: 'config.view',
      },
      {
        label: 'Harness Configs',
        icon: Bot,
        to: '/harness-configs',
        inProject: true,
        permission: 'config.view',
      },
      {
        label: 'Playground',
        icon: SquareTerminal,
        to: '/playground',
        inProject: true,
        permission: 'chat.use',
      },
    ],
  },
  {
    label: 'Evaluate',
    items: [
      {
        label: 'Task Sets',
        icon: ListChecks,
        to: '/tasks',
        covers: ['/reviews'],
        inProject: true,
        permission: 'task.view',
      },
      {
        label: 'Experiments',
        icon: FlaskConical,
        to: '/experiments',
        covers: ['/runs', '/trials', '/trial-comparison'],
        inProject: true,
        permission: 'experiment.view',
      },
      {
        label: 'Rubrics',
        icon: ClipboardList,
        to: '/rubrics',
        inProject: true,
        permission: 'rubric.view',
      },
      {
        label: 'Reviews',
        icon: ClipboardCheck,
        to: '/reviews',
        inProject: true,
        permission: 'task.review',
      },
      {
        label: 'Diagnoses',
        icon: FileSearch,
        to: '/diagnoses',
        inProject: true,
        permission: 'trial.diagnose',
      },
    ],
  },
  {
    label: 'Deploy',
    items: [
      {
        label: 'Chat Deployments',
        icon: MessagesSquare,
        to: '/chat-deployments',
        inProject: true,
        permission: 'deployment.view',
      },
      {
        label: 'API Deployments',
        icon: Send,
        to: '/api-deployments',
        covers: ['/deployments', '/api'],
        inProject: true,
        permission: 'deployment.view',
      },
    ],
  },
  {
    label: 'Project',
    items: [
      {
        label: 'Change history',
        icon: History,
        to: '/history',
        permission: 'project.view',
        inProject: true,
      },
      { label: 'People', icon: Users, to: '/people', inProject: true, permission: 'user.view' },
      {
        label: 'Project settings',
        icon: Settings,
        to: '/settings',
        inProject: true,
        permission: 'limits.configure',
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
      { label: 'Setup', icon: Server, to: '/setup', permission: 'status.view' },
    ],
  },
];
