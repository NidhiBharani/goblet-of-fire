# Web UI

**Pages own data and navigation. Shared components own presentation.** Start with [existing components](src/ui) and keep page-specific layout in scoped CSS.

## Add a screen

1. Register a lazy `page()` in [the router](src/router.ts). Add permitted links in [navigation](src/shell/navigation.ts). Use `covers` for routes outside their parent path.
2. Read with [useAnswer](src/api/use-answer.ts), write with [useAction](src/api/use-action.ts) and keep server data in TanStack Query. Keep a list's filters in the address with [useQueryFilters](src/ui/use-query-filters.ts). Pinia holds session state and unsaved changes.
3. Compose `PageHead`, optional `PageTabs` and `AppCard`. Keep one primary action visible. Use [theme tokens](src/ui/tokens.css) for light and dark modes and [shared classes](src/style.css) for spacing and controls.

## Choose a component

| Need | Start with |
| --- | --- |
| Label, error or disabled reason | [FormField](src/ui/FormField.vue) |
| Compact choices or filters | `ChoiceButtons`, `OptionCards`, `FilterPills` |
| Large results | [DataTable](src/ui/DataTable.vue) with `max-rows` and `class="number"` on numeric headings and cells |
| Pending, failed or empty reads | `LoadingState`, `PageFailure` with retry, `EmptyState` |
| Writes and state changes | `ActionNote`, `AppNote`, `StateBadge` with words and an icon |

## Charts and figures

Print the numbers alongside [SVG charts](src/ui/charts) for screen readers. Use [one scale](src/ui/charts/scale.ts) across compared values. [Config colours](src/ui/config-colour.ts) follow plan order, with the baseline at zero. Use [showCost](src/trials/trace-figures.ts) for small amounts and [shared labels](src/ui/words.ts) for API values.

## Verify

Run `pnpm --filter @goblet/web types`. Check [browser flows](../../e2e/tests) at 390 and 1280 pixels, with keyboard navigation and both themes. In print, hide controls with `screen-only` and spell out active filters.
