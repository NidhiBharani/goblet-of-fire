# Web screen parts

Every screen is built from the parts below, which come from the storyboard's own design system (`docs/design/storyboard/`, the `<style>` that all its screens share). Look here before writing markup or CSS. A part that two screens need and that is missing is added here, not copied.

## Rules

1. **Colour, font and state come from `src/ui/tokens.css`.** A screen never writes a colour. Flat colour only: no gradient, no shadow. The theme follows the system by default. Account offers light and dark overrides for this browser.
2. **A screen owns its data and navigation; a part owns its look.** Parts take values and links and emit actions. They never call the API.
3. **Scoped CSS in a screen is for the layout of that screen alone.** If it draws a border, a badge, a bar, a chart or a control, there is a part for it, or one is missing.
4. **Server data is read with `useAnswer` and changed with `useAction`** (`src/api/`), so it stays in the TanStack Query cache. Pinia holds only the session and what is not saved yet.
5. **The text is part of the design.** Titles are nouns. A state is a word with an icon, never colour alone. A chart draws figures that are also printed.
6. **Lines of a page:** `PageHead`, then `PageTabs` if it has any, then cards 14px apart. Body text is 13px; only a page title is larger, and the one figure or finding a card is about.
7. It works at 1280px and 390px wide, and with a keyboard alone.

## Parts in `src/ui/`

| Part | Use |
| --- | --- |
| `PageHead` | The top of a page: breadcrumb, title, state, one line of context, actions. One primary action at most. A long line of context goes under the title before the actions leave its side. |
| `PageTabs` | Links to the pages of one thing. Arrow keys, Home and End move focus. On a phone the row scrolls to the open page, and an arrow stands where it goes on. |
| `AppCard` | A titled part of a page. `aside` stands opposite the title. `flush` for a list or conversation that draws its own edges. |
| `DataTable` | A table that scrolls inside its card, and says so where it is wider than that. `max-rows` for a long one: it shows that many whole rows under a heading that stays. Set `--lines` for rows of more than one line. Figures get `class="number"` on both the heading and the cell. |
| `FormField` | A label above one control, with hint and error. `<FormField label="Name" v-slot="{ field }"><input v-bind="field" /></FormField>`. `locked` is why a disabled control cannot be used. `#action` is what sends the control alone, beside it. |
| `TableDetails` | A compact summary for a list inside a cell. Set `fold` for long lists. Keep actions and critical warnings visible and put the complete list in the default slot. |
| `AllowedMark` | Yes or No in a table, or what is supported, with a check. |
| `FormRow` | A setting: its name and source on the left, its control on the right. |
| `CheckField` | A checkbox with its label and a line about it. `v-model` takes a yes or no, or a list with `value`. |
| `ChoiceButtons` | One of a few short choices, all in view. `label` names the choice where nothing around it does. `decision` for one that is still to be made: each choice is a button of its own. |
| `OptionCards` | One of a few choices that each need a line of explanation, or a reason why they are locked. Each option can say itself that it is `pressed`. |
| `CheckOption` | Several of a few things, side by side: each a bordered checkbox with a name and a short note. `CheckField` is for one yes or no in a form. |
| `FileButton` | A button that opens the file chooser. |
| `ListDetail` | Choose one of many things and show it below. |
| `FilterPills` | Filter by named choices with counts. Set `--label-width` where two stand under each other. |
| `LockedOption` | A control that cannot be used, and why. `wide` for a control as wide as its column. |
| `LockedChoices` | The choices a select has disabled, each with its reason. An option never holds its reason: it is cut off there. |
| `StateBadge` | A state in words with an icon and a tone. `sign` for waiting, live, locked or over, and for a change that is a rise, a fall or unsure. `narrow` in a column no wider than the word: the icon stands over it. |
| `StateLine` | A checked thing in a list or a cell: a state as an icon, then a sentence. |
| `AppNote` | Something to know here, with `actions`. Tones as `StateBadge`. `announce` if it appeared because of what the person did, `locked` if it says what is kept back for now. |
| `ErrorNote` | A failure with its reason, announced. A failed read passes `what` could not be loaded and the `retry` of its `useAnswer`, or a list of them, for the button that tries again. `actions` for anything else. |
| `PageFailure` | A page whose thing could not be read: `title`, the way back in `breadcrumb`, and the failure with `retry`. |
| `ActionNote` | How an action went: the `failure` and `notice` of `useAction`, beside the button that started it. |
| `EmptyState` | What would be here, and the action that fills it. |
| `LoadingState` | A pending read. `cards` holds the place of what will come, for a page of many cards. |
| `ModalDialog` | A modal with `title` and `actions`. Remove it on `close`. Escape dismisses it. |
| `PersonName` | A person with a coloured initial. The slot is a second line, such as the role. |
| `ConfigName` | A config of an experiment with its chart colour. Place 0 is the baseline. |
| `ValueChange` | An old value and the new one. |
| `MarkedText` | A text with the `words` that something here is about marked in it. |
| `ChangedWords` | A text with the words that another version of it (`other`) does not have marked. `old` for the earlier of the two. |
| `CodeBlock` | Code, a command or a file as it is. `marked` are the lines that differ from another. |
| `CopyButton` | Copies a text and says so. |
| `FigureStrip` | The few figures a page is about. The last row is always full. Not decoration: only figures the page's decision needs. `share` draws how much of a limit is used. `colour` marks a figure with its colour in the chart in the slot. |

`words.ts` says what the API spells in code: `harnessName`, `harnessBuild`, `configVersionName` for "House harness v4", `inWords` for a stored value such as `on_from_seed` on its own, `plainWords` for one inside a sentence, `midSentence` for words that stand on their own elsewhere, and `counted` for "1 task" and "2 tasks".

A cost is written with `showCost` (`src/trials/trace-figures.ts`), or `dollars` where it may be unknown: cents, or three figures for a sum that cents would round away.

## Charts in `src/ui/charts/`

Own SVG on one scale (`scale.ts`). They are hidden from screen readers, so the figures are always printed beside them.

| Part | Use |
| --- | --- |
| `ShareBar` | A pass rate, or how much of a limit is used (`thin`). `mark` draws a pass mark. `bare` for a count beside others on one scale. |
| `IntervalPlot` | A change with its interval around no change. `axis` adds the scale. |
| `SparkLine` | How one figure moved, the oldest value first. `FigureStrip` draws it from `trend`. |
| `PairPlot` | The two pass rates of one task. `colour` when the baseline is not the experiment's own. |
| `PartsBar` | The parts of a whole as one low bar, such as trials by where they are. |
| `CountCells` | One cell for each thing, darker the more of its count is reached. |
| `ShadeCell` | A figure of a grid on a tint that is darker the larger it is. `thin` for one line. |
| `RateRange` | A pass rate with its interval on an upright scale. One in each column of a table, they read as one chart. `bar` draws the rate as a column of that colour. |
| `PassPips` | A square for each trial of a task, filled for those that passed. |

A config has the same colour in every chart of its experiment: `configColour(place)`.

## Classes in `src/style.css`

`button` (`primary`), `link` (an action or page), `name` (a thing with its own page), `muted`, `mono`, `quoted` (`new` for the text that takes the place of another), `stack`, `rows`, `split`, `columns` (`even`, `three`), `column`, `values` (names and values, `--label-width`), `field`, `fields` (`--field-width`), `toolbar`, `page-actions`, `number`, `hidden-text`, `screen-only`.

## Paper

A page prints without the sidebar, tabs and `page-actions`, and its tables are whole. Give `screen-only` to anything else that is of no use on paper, and say in words what a hidden filter leaves out.

## Navigation

`src/shell/AppShell.vue` shows the session's projects and permitted navigation. Add a screen's `to` in `src/shell/navigation.ts` when its route is ready. Project paths are relative to the selected project. `covers` names the addresses whose pages belong to a screen without being below it, for a person who has no screen at that address. In `src/router.ts` a screen is loaded through `page()`, which asks again when its code gets lost on the way.
