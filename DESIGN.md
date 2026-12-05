# SENTINEL design system

Mode: operate. An on-call engineer reads this under pressure, so precision and hierarchy come before expression.

## Identity: the triage console

One continuous canvas. Regions are separated by rules, columns and type, not by cards. Severity is drawn to scale and
by shape (square, triangle, diamond, circle), never colour alone. The only dark command surface left is the
data-route diagram in Settings.

* **Sidebar:** permanent above 760 px, 248 px wide, no collapsed mode. The active page is cut out of the rail and joins
  the canvas. It carries search, activity, theme, the open severity split, open critical incidents (hidden on short
  screens) and the processing mode. At 760 px and below the same contents open as a drawer.
* **Overview:** severity scale (filters the queue), one line of totals, priority queue beside a preview of the selected
  case, then a service-by-incident exposure matrix and the activity ledger.
* **Investigation:** context (confidence, status, services, verification, input) | account (diagnosis, propagation,
  observed against inferred, one time-ordered sequence with cited log lines and stack traces in place) | actions with
  runbook passages that open under the step that cites them.

Not used: gradients, glows, drop shadows, capsule shapes, live-indicator dots, purple, fade entrances, slogans,
explanatory filler.

### Overview concepts considered

| Concept | Arrangement | Verdict |
|---|---|---|
| A. Triage console | queue and selected case side by side, severity scale above | chosen: the queue is on the first screen and a case can be judged without leaving it |
| B. Exposure matrix | services by incidents fills the page | kept as a secondary region: good for shared dependencies, poor for deciding what to do first |
| C. Shift briefing | large written summary over a numbered list, activity column | rejected: headline spends the first screen and repeats the list |

## Tokens (`frontend/src/styles.css`)

| Group | Tokens |
|---|---|
| Surfaces | `--canvas` `--surface` `--raised` `--sunken`, rail `--rail*`, severity `--sev-*` |
| Text | `--ink` `--muted` |
| Borders | `--line` `--line-strong` |
| Accent | `--accent` `--accent-ink` `--accent-soft` |
| Semantic | `--bad` (critical, failure) `--warn` (attention) `--good` (verified, resolved), each with `-soft`; blue is `--accent` |
| Radii | `--r1` 3 marks and badges · `--r2` 4 controls · `--r3` 6 floating panels · `--r4` 8 dialogs |
| Spacing | 4 px base; regions separated by a rule and 14 to 28 px |
| Motion | `--fast` 120 ms · `--base` 180 ms · `--slow` 260 ms · `--ease` cubic-bezier(.2,.8,.2,1) |
| Focus | 2 px `--accent` outline, 2 px offset, on every control |
| Elevation | none. Floating layers are separated by a strong border and, for dialogs, a dimmed backdrop |

## Type

| Role | Face |
|---|---|
| Headings and figures | Archivo variable, condensed (width 62 to 78%), heavy |
| Body and controls | Archivo variable, normal width |
| Logs, commands, stack traces, identifiers, runbook source | JetBrains Mono variable |

Both are SIL OFL 1.1, self-hosted from `@fontsource-variable/*`. Mono is only for technical evidence.

## Component states

Default, hover (stronger border or raised fill), focus (ring), active (pressed scale on buttons), selected
(`aria-selected` / `aria-current` / checked, shown by fill and weight, never colour alone), disabled (50%,
no pointer), loading (skeleton or disabled with a status message), error (`Problem`, or `--bad` text beside the field).

## Component adoption plan

No component library was installed. SENTINEL styles with plain CSS; shadcn, ReUI, Spectrum and Motion Primitives
all assume Tailwind plus Radix or Base UI, and several add framer-motion. Adding them would mean a second styling
system and tens of kilobytes for patterns the platform now covers. So patterns were **studied and rewritten** in
`frontend/src/kit.tsx`; no source was copied.

| SENTINEL component | Pattern studied in | Licence | Screens | Why | How | Accessibility |
|---|---|---|---|---|---|---|
| `Menu` | shadcn/ui `dropdown-menu`; React Aria `useMenuTrigger` | MIT; Apache-2.0 | shell, incidents, workspace | contextual actions without button rows | rewritten | `role=menu`, arrows, Home/End, Escape returns focus |
| `Drawer`, `Confirm` | shadcn/ui `sheet`, `alert-dialog` | MIT | incidents, workspace, logs | detail without losing place; safe delete | rewritten on `<dialog>` | native modal focus trap and Escape, labelled |
| `MultiSelect` | ReUI `filters` | MIT | incidents, logs | several severities or services at once | rewritten | native checkboxes, search field, Escape |
| `Segmented` | Motion Primitives `animated-background` | MIT | incidents, workspace, logs, settings | one-tap status and level switching | rewritten, CSS only | native radio group |
| `Tabs` | React Aria `useTabList` | Apache-2.0 | workspace, logs | keeps the deep detail one screen long | rewritten | `role=tablist`, arrow keys, roving tabindex |
| `CodeBlock` | ReUI `code-block` | MIT | workspace, logs, runbooks | evidence with source, line numbers, copy | rewritten, no highlighter | real text, labelled copy button |
| Timeline list | ReUI `timeline` anatomy | MIT | overview, workspace | propagation and activity read in order | CSS on `<ol>` | ordered list semantics |
| Data grid behaviour | ReUI `data-grid` | MIT | incidents | sort, filter, preview, row actions | extended own table | `aria-sort`, links stay links |
| Command palette | Spectrum UI `command-palette` | Apache-2.0 | global | grouped results with key hints | extended own | combobox and listbox |
| Activity centre | Spectrum UI `notification-bell` | Apache-2.0 | global | recent investigation events | rewritten, stored data only | labelled count, no motion |

Not adopted: **Storybook** (one app, one developer; the kit has tests instead), the **Spectrum UI MCP server** (it
is not needed: nothing is installed from that registry), ReUI Pro blocks (paid), glow, tilt,
spotlight and text-effect primitives (decoration an operational tool does not need).

## Responsive rules

* ≤1180: the workspace becomes context facts, then the account, then actions, then verification and input; the log
  inspector becomes a bottom sheet.
* ≤1099: the Overview preview is dropped and a queue row opens the case.
* ≤1100: incident rows become cards, with a sort control replacing the headers.
* ≤760: the sidebar becomes a drawer, filters collapse, drawers become full-width sheets, targets are at least 40 px.

## Compositions studied for this revision

shadcn/ui's dashboard example keeps its sidebar with `collapsible="none"` beside an inset content area; SENTINEL's
permanent sidebar follows that arrangement, rewritten in plain CSS. File listings for ReUI, Spectrum UI and React
Aria were checked for sidebar, resizable and data-grid compositions; nothing was installed or copied. Motion
Primitives has no application layouts.
