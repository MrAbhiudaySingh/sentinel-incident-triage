# SENTINEL design system

Mode: operate. An on-call engineer reads this under pressure, so precision and hierarchy come before expression.

## Identity: the deck

Every screen has at most one **deck**: a deep navy command surface, dark in both themes, holding the answer the screen
exists to give (current situation on Overview, the incident's identity and verdict in the workspace, where data goes in
Settings). Everything else sits on quiet slate surfaces. Inside `.deck` the colour tokens are redefined, so ordinary
components work there unchanged.

Not used: gradients, glows, drop shadows, capsule shapes, live-indicator dots, purple, fade entrances, slogans,
explanatory filler.

## Tokens (`frontend/src/styles.css`)

| Group | Tokens |
|---|---|
| Surfaces | `--canvas` `--surface` `--raised` `--sunken` |
| Text | `--ink` `--muted` |
| Borders | `--line` `--line-strong` |
| Accent | `--accent` `--accent-ink` `--accent-soft` |
| Semantic | `--bad` (critical, failure) `--warn` (attention) `--good` (verified, resolved), each with `-soft`; blue is `--accent` |
| Radii | `--r1` 5 badges · `--r2` 8 controls · `--r3` 12 panels · `--r4` 16 deck |
| Spacing | 4 px base; panels pad 18, page gap 18 |
| Motion | `--fast` 120 ms · `--base` 180 ms · `--slow` 260 ms · `--ease` cubic-bezier(.2,.8,.2,1) |
| Focus | 2 px `--accent` outline, 2 px offset, on every control |
| Elevation | none. Floating layers are separated by a strong border and, for dialogs, a dimmed backdrop |

## Type

| Role | Face |
|---|---|
| Display (page titles, deck headline, figures) | Archivo variable, width 112% |
| Body and controls | Inter variable |
| Logs, commands, stack traces, identifiers, runbook source | JetBrains Mono variable |

All three are SIL OFL 1.1, self-hosted from `@fontsource-variable/*`. Mono is only for technical evidence.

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

* ≤1180: the workspace rail drops under the finding; the log inspector becomes a bottom sheet.
* ≤1100: incident rows become cards, with a sort control replacing the headers.
* ≤760: sidebar becomes a bottom bar, filters collapse, drawers become full-width sheets, targets are at least 40 px.
