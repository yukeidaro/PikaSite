---
name: "PikaSite"
description: "A quiet slate interface in the shadcn/ui manner: white surfaces, near-black primary actions, thin borders, one radius scale and soft shadows. Pika's yellow is kept for the mascot only."
colors:
  background: "#ffffff"
  foreground: "#020617"
  card: "#ffffff"
  primary: "#0f172a"
  primary-hover: "#1e293b"
  primary-foreground: "#f8fafc"
  secondary: "#f1f5f9"
  muted-foreground: "#64748b"
  muted-text: "#475569"
  border: "#e2e8f0"
  input: "#e2e8f0"
  ring: "#94a3b8"
  destructive: "#dc2626"
  success-text: "#047857"
  success-tint: "#ecfdf5"
  warning-text: "#b45309"
  warning-tint: "#fffbeb"
  danger-text: "#b91c1c"
  danger-tint: "#fef2f2"
  info-text: "#0369a1"
  info-tint: "#f0f9ff"
  pika-yellow: "#ffd35a"
  dark-background: "#020617"
  dark-foreground: "#f8fafc"
  dark-card: "#0f172a"
  dark-border: "#1e293b"
  dark-primary: "#e2e8f0"
  dark-primary-foreground: "#0f172a"
  dark-muted-foreground: "#94a3b8"
typography:
  body:
    fontFamily: "\"Inter\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", \"Hiragino Kaku Gothic ProN\", \"Noto Sans JP\", sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.7
  title:
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
  display:
    fontSize: "clamp(32px, 3vw, 43px)"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-.025em"
  label:
    fontSize: "13px"
    fontWeight: 500
  support:
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.6
  button:
    fontWeight: 500
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  circle: "50%"
shadows:
  xs: "0 1px 2px 0 rgb(0 0 0 / .05)"
  sm: "0 1px 3px 0 rgb(0 0 0 / .1), 0 1px 2px -1px rgb(0 0 0 / .1)"
  md: "0 4px 6px -1px rgb(0 0 0 / .1), 0 2px 4px -2px rgb(0 0 0 / .1)"
  lg: "0 10px 15px -3px rgb(0 0 0 / .1), 0 4px 6px -4px rgb(0 0 0 / .1)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    borderColor: "{colors.input}"
    rounded: "{rounded.md}"
  button-outline-hover:
    backgroundColor: "{colors.secondary}"
  field:
    backgroundColor: "{colors.background}"
    borderColor: "{colors.input}"
    rounded: "{rounded.md}"
  card:
    backgroundColor: "{colors.card}"
    borderColor: "{colors.border}"
    rounded: "{rounded.xl}"
  tab-list:
    backgroundColor: "{colors.secondary}"
    rounded: "{rounded.lg}"
  tab-active:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  badge:
    rounded: "{rounded.sm}"
  composer:
    backgroundColor: "{colors.card}"
    borderColor: "{colors.border}"
    rounded: "{rounded.xl}"
    height: "148px"
  composer-send:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.circle}"
    height: "40px"
    width: "40px"
  map-search:
    backgroundColor: "{colors.background}"
    height: "62px"
  map-search-action:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "44px"
---

# Design System: PikaSite

## Overview

Since 2026-12-10 PikaSite follows the look of shadcn/ui's slate theme, with
[satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin) (MIT) as the reference. Yu asked for this because the
earlier cream-and-gold surface with a serif headline and a dark glowing composer read as machine-made.

The app does not use Tailwind or the shadcn components. The reference supplies the visual rules only: the palette, the
radius scale, the shadows, and how buttons, fields, tabs, cards and badges are drawn. They are written as CSS variables at
the top of `src/styles.css` and applied by plain CSS.

**Key characteristics**

- White surfaces, slate text, thin slate borders. No tinted page backgrounds, glows or decorative gradients.
- One primary action per area, drawn near-black with light text. Every other action is an outline button.
- Colour carries meaning only: green for confirmed, amber for partly known, red for a blocker, blue for information.
- Pika's yellow belongs to the mascot. It is not an accent colour for controls.

## Colours

The tokens are `--background`, `--foreground`, `--card`, `--primary`, `--primary-hover`, `--primary-foreground`,
`--secondary`, `--muted-foreground`, `--input`, `--ring` and `--destructive`. Older rules still use `--ink`, `--muted`,
`--line`, `--paper`, `--soft`, `--gold`, `--accent-ink` and similar names; `:root` defines those in terms of the tokens, so
they must not be given their own values again.

Literal colours in the stylesheets come from the slate scale plus four semantic families (emerald, amber, red, sky) and
violet for "estimate" chips. Do not add a colour outside these scales. Small secondary text uses `--muted` (`#475569`) so
11–12px Japanese text stays readable on slate-100 fills; `--muted-foreground` (`#64748b`) is for descriptions on white.

Three groups keep their own colours on purpose, because they mirror something else:

- Map legend swatches and keys (`.layer-swatch`, `.*-key`, `.basemap-preview`) match the colours drawn on the map.
- The Pika mascot (`.pika-*`) and the empty-state illustration (`.iso-*`).
- The printed 初期スクリーニング報告書 (`.screening-report`), which follows the customer's document template.

## Typography

One sans stack for everything: Inter if the device has it, then the system UI font, then Hiragino Kaku Gothic ProN /
Noto Sans JP. Inter is not bundled. Numbers use the same font with tabular figures; there is no monospace for scores or
statistics. Headings are weight 600 with slightly tight tracking. Labels are not letter-spaced or upper-cased. The only
serif left is the printed screening report.

## Shape and depth

Radius: 4px for tiny chips, 6px for badges, 8px for buttons and fields, 10px for tab lists, notices and dialogs, 14px for
cards and the composers. Circles are for dots, the send button and switch thumbs. Pills are not used for buttons.

Shadows are the four `--shadow-*` steps. A drop shadow says "this floats above the map or the page"; cards in a column
use a border and at most `--shadow-xs`. Dialog backdrops are plain black at 50%, with no blur.

Focus is a 2px `--ring` outline with a 2px offset, the same everywhere. Composers show focus as a ring on the whole box.

## Components

- **Buttons.** `.button.primary` is the single main action of a region. `.button.secondary` and the step buttons
  (`.action-pill`) are outline buttons. Existing minimum heights (40–44px targets) stay as they are.
- **Fields.** Any input or textarea without its own rule gets a 1px `--input` border and 8px radius.
- **Tabs.** Panel tabs are an underline on the active item. The four deliverable tabs (`.sheet-tabs`) are a segmented
  list: a slate-100 track with the active tab as a white tile.
- **Badges and notices.** Neutral by default; a semantic family only when the state is semantic.
- **Entry screen (AgentHome).** White page, one Pika, a sans headline, one bordered composer (148px high, 96px text
  area, 40px send). Run, candidate and inquiry blocks are ordinary white cards. All of its colours are the `--a-*`
  tokens defined in the last section of `src/agent.css`; the light and dark looks differ only in that pair of blocks.
  The page follows the device's light or dark setting.
- **Survey field.** The procedural dot field behind the entry is kept, in slate at low opacity. It is decoration, never
  geographic evidence.
- **Motion.** The active-step shimmer, graph flow, node pulse and result rise explain progress and stop under reduced
  motion. No other animation is decorative.

## Layout facts that did not change

The default route and `#agent` show AgentHome; `?workspace=research` opens the research conversation; `?workspace=map`
and `#map` open the parcel workspace. Parcel search is 62px high with a 44px action in both languages. The research
composer is 128px high at entry. Desktop and narrow desktop panels (1440, 1280, 1000px) are the supported target.

## Do

- Use the tokens. If a new state needs a colour, pick it from the scales above.
- Keep one primary button per region.
- Keep unknown evidence states visible and label inquiries as drafts.

## Don't

- Don't bring back gold as a control colour, cream page backgrounds, serif headlines, glows or gradient fills.
- Don't make buttons pill-shaped or letter-space small labels.
- Don't recolour map legend swatches away from the map's own colours.
- Don't present the survey field, sample evaluation or drafted inquiries as live discovery or completed outreach.

## Known debt

`src/styles.css` is still layered: older rules stay above, and a component layer at the end of the file sets the final
look. Colours, radii and shadows in the older rules were normalised to the tokens, but the rules were not merged.
