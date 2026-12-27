# Web screen parts

Every screen is built from the parts below, which come from the storyboard's own design system (`docs/design/storyboard/`, the `<style>` that all its screens share). Look here before writing markup or CSS. A part that two screens need and that is missing is added here, not copied.

## Rules

1. **Colour, font and state come from `src/ui/tokens.css`.** A screen never writes a colour. Flat colour only: no gradient, no shadow, no theme selector.
2. **A screen owns its data and navigation; a part owns its look.** Parts take values and links and emit actions. They never call the API.
3. **Scoped CSS in a screen is for the layout of that screen alone.** If it draws a border, a badge, a bar, a chart or a control, there is a part for it, or one is missing.
4. **Server data is read with `useAnswer` and changed with `useAction`** (`src/api/`), so it stays in the TanStack Query cache. Pinia holds only the session and what is not saved yet.
5. **The text is part of the design.** Titles are nouns. A state is a word with an icon, never colour alone. A chart draws figures that are also printed.
6. **Lines of a page:** `PageHead`, then `PageTabs` if it has any, then cards 14px apart. Body text is 13px; only a page title is larger, and the one figure or finding a card is about.
7. It works at 1280px and 390px wide, and with a keyboard alone.

## Parts in `src/ui/`

| Part            | Use                                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PageHead`      | The top of a page: breadcrumb, title, state, one line of context, actions. One primary action at most.                                                                  |
| `PageTabs`      | Links to the pages of one thing. Arrow keys, Home and End move focus.                                                                                                   |
| `AppCard`       | A titled part of a page. `aside` stands opposite the title. `flush` for a list or conversation that draws its own edges.                                                |
| `DataTable`     | A table that scrolls inside its card. Figures get `class="number"` on both the heading and the cell.                                                                    |
| `FormField`     | A label above one control, with hint and error. `<FormField label="Name" v-slot="{ field }"><input v-bind="field" /></FormField>`                                       |
| `FormRow`       | A setting: its name and source on the left, its control on the right.                                                                                                   |
| `ChoiceButtons` | One of a few short choices, all in view.                                                                                                                                |
| `OptionCards`   | One of a few choices that each need a line of explanation, or a reason why they are locked.                                                                             |
| `ListDetail`    | Choose one of many things and show it below.                                                                                                                            |
| `FilterPills`   | Filter by named choices with counts.                                                                                                                                    |
| `LockedOption`  | A control that cannot be used, and why.                                                                                                                                 |
| `StateBadge`    | A state in words with an icon and a tone. `sign` for waiting, live, locked or over, and for a change that is a rise, a fall or unsure.                                  |
| `AppNote`       | Something to know here, with `actions`. Tones as `StateBadge`. `announce` if it appeared because of what the person did, `locked` if it says what is kept back for now. |
| `ErrorNote`     | A failure with its reason, announced.                                                                                                                                   |
| `EmptyState`    | What would be here, and the action that fills it.                                                                                                                       |
| `LoadingState`  | A pending read.                                                                                                                                                         |
| `ModalDialog`   | A modal with `title` and `actions`. Remove it on `close`. Escape dismisses it.                                                                                          |
| `PersonName`    | A person with a coloured initial. The slot is a second line, such as the role.                                                                                          |
| `ConfigName`    | A config of an experiment with its chart colour. Place 0 is the baseline.                                                                                               |
| `ValueChange`   | An old value and the new one.                                                                                                                                           |
| `CodeBlock`     | Code, a command or a file as it is.                                                                                                                                     |
| `FigureStrip`   | The few figures a page is about. Not decoration: only figures the page's decision needs. `colour` marks a figure with its colour in the chart in the slot.              |

## Charts in `src/ui/charts/`

Own SVG on one scale (`scale.ts`). They are hidden from screen readers, so the figures are always printed beside them.

| Part           | Use                                                                                     |
| -------------- | --------------------------------------------------------------------------------------- |
| `ShareBar`     | A pass rate, or how much of a limit is used (`thin`). `mark` draws a pass mark.         |
| `IntervalPlot` | A change with its interval around no change. `axis` adds the scale.                     |
| `PairPlot`     | The two pass rates of one task. `colour` when the baseline is not the experiment's own. |
| `PartsBar`     | The parts of a whole as one low bar, such as trials by where they are.                  |
| `CountCells`   | One cell for each thing, darker the more of its count is reached.                       |
| `ShadeCell`    | A figure of a grid on a tint that is darker the larger it is.                           |
| `PassPips`     | A square for each trial of a task, filled for those that passed.                        |

A config has the same colour in every chart of its experiment: `configColour(place)`.

## Classes in `src/style.css`

`button` (`primary`), `link` (an action or page), `name` (a thing with its own page), `muted`, `mono`, `quoted`, `stack`, `rows`, `split`, `columns` (`even`, `three`), `column`, `values` (names and values, `--label-width`), `field`, `fields` (`--field-width`), `toolbar`, `page-actions`, `number`, `hidden-text`.

## Navigation

`src/shell/AppShell.vue` shows the session's projects and permitted navigation. Add a screen's `to` in `src/shell/navigation.ts` when its route is ready. Project paths are relative to the selected project.
