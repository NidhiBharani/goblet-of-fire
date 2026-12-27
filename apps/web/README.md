# Web screen parts

Screens own data and navigation. Pass values, actions and links into the parts below.

| File under `src/ui/` | When to use it |
| --- | --- |
| `PageHead.vue` | Start a page with a title and optional breadcrumb, state, context and actions. |
| `PageTabs.vue` | Group links to related pages in a named navigation area. Arrow keys, Home and End move focus. |
| `DataTable.vue` | Give table headings and rows a scrolling container and optional minimum width. |
| `FilterPills.vue` | Filter by named choices with optional counts and pressed states. |
| `ModalDialog.vue` | Mount a modal with a heading ID. Remove it on close. Escape dismisses it. |
| `FormRow.vue` | Group a field with its label, hint and inline error. Use the slot's labelledBy on the control. |
| `LockedOption.vue` | Disable a control and explain why it is unavailable. |
| `StateBadge.vue` | Pair a state in words with an icon and tone. |
| `EmptyState.vue` | Explain an empty collection after loading. |
| `LoadingState.vue` | Announce a pending read. |
| `ErrorNote.vue` | Announce a failure with its reason. |
| `ListDetail.vue` | Choose one item and display its detail below the choices. |

`src/shell/AppShell.vue` shows the session's projects and permitted navigation. Add a screen's `to` in `src/shell/navigation.ts` when its route is ready. Project paths are relative to the selected project.
