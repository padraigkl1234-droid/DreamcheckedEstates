# INVICTUS — Fire panel page redesign (Claude Code handoff)

Paste everything below the line into Claude Code from the root of the INVICTUS repo.

Before you start, put `FireMain.dc.html` and `FireReport.dc.html` in `docs/design/fire-panel/`. This brief assumes the CCTV redesign (`cctv-redesign-claude-code.md`) is either done or being built alongside it, because both pages must share the same components.

---

## Task

Redesign the existing **Fire panel** page in INVICTUS so it matches the redesigned CCTV page. Replace the "Log a change" flow with a structured side panel that changes its fields depending on the type of change.

Keep every current feature and data flow:
- logging Fire, Fault, Disable and Enable
- health %
- the 7-day chart
- the log with filters
- Excel and PDF export
- editing and deleting log entries
- the existing health rules (Fire −5, Fault −3, Disable −5, Enable gives the points back)

### Reference designs

- `docs/design/fire-panel/FireMain.dc.html` is the page.
- `docs/design/fire-panel/FireReport.dc.html` is the side panel.

These are design-tool files:
- The markup inside `<x-dc>` is the layout, and its inline styles are the exact values to copy.
- The `<script data-dc-script>` block shows the filter and selection logic.
- Do **not** copy the `<x-dc>`, `<sc-for>`, `<sc-if>` or `DCLogic` syntax. Rebuild the design with the app's own framework and components.

### Before writing code

1. Find the current Fire panel page, its components, its data model and API, and the health calculation, including the "back in Xh if nothing else happens" 24-hour fault rule. Summarise them back to me.
2. **Share components with the CCTV page.** The two pages have the same building blocks. Build each of these once (or reuse it if the CCTV work already made it) and use it on both pages:
   - `PageHeader` (breadcrumb, title, status line, actions)
   - `KpiTile`
   - `StatusTag`
   - `OpenItemsTable` (card with header, count pill and a horizontally scrolling table)
   - `CheckCard`
   - `HealthTrendChart`
   - `ActivityLog` (period select, Export menu, filter chips, table, empty state)
   - `ReportDrawer` shell (header, scrolling body, sticky footer with a health preview)
   - `ToggleCardGroup`
   - `ChipMultiSelect`
   - `ContractorBox`

   Each page only passes its own config: its types, colours, columns and wording.
3. List any data the backend doesn't have yet (see **Data changes** below) and propose a migration before building anything.

### Do not

- Use the cartoon fire-alarm illustration, the "FIRE ALARM" panel, the lamp row or the four coloured buttons. Remove them, and anything that only they import.
- Use emoji or gradients.
- Hard-code sample data.

---

## Design tokens

Use the same tokens as the CCTV brief: `bg #F6F5F1`, `surface #FFFFFF`, `border #E4E1D9`, `divider #EEECE6`, `control-border #D9D5CC`, `text #16181D`, `text-2 #3A3E47` and `muted #5B606B`.

Fonts and sizing are also the same:
- Inter for text.
- JetBrains Mono for every number, time, duration, percentage and reference.
- Corner radius: cards 12px, controls 8px, tags 6px, chips 999px.
- Button heights: 44px for primary actions, 36px for in-table and toolbar buttons.

Fire-specific type tones. Each pair is text colour then background colour, plus the dot colour used on KPI tiles:

| Type | Text | Background | Dot |
|---|---|---|---|
| Fire | `#B42318` | `#FDECEA` | `#D92D20` |
| Fault | `#854D0E` | `#FEF3C7` | `#D97706` |
| Disablement | `#9A3412` | `#FFEDD5` | `#EA580C` |
| Re-enabled | `#08703F` | `#E8F5EE` | `#12A150` |
| Event mode | `#2F4A7A` | `#EEF2F8` | none |
| Test | `#3A3E47` | `#F1EFEA` | none |

Always pair a colour with a text label. Never use colour alone to show a status.

## Wording

| Old | New |
|---|---|
| Disable | **Disablement** |
| Enable | **Re-enable** (button) / **Re-enabled** (log type) |
| Fire | **Fire / alarm** in the form, **Fire** in the log |
| Fault | stays **Fault** |
| Log | **Activity log** |

Two new types: **Event mode** and **Weekly test**.

---

## Page layout (`FireMain.dc.html`)

### 1. Header

- Breadcrumb: "Estates / Fire safety".
- Title: H1 "Fire panel".
- Status line:
  - A tag that summarises the panel, worst first:
    - "Fire" in red if there's an active fire, otherwise
    - "Fault · N disablements" in amber, otherwise
    - "Normal" in green.
  - Then plain text: "No fire condition · Power normal · updated HH:MM".
  - Show "Event mode" here as well while it's on.
- Actions:
  - **Log weekly test** (secondary button)
  - **Log a change** (primary button, plus icon)

### 2. KPI strip

Five tiles in a `repeat(auto-fit, minmax(200px, 1fr))` grid:

1. **Panel health**: the % value, a Healthy tag, a progress bar, and "Down N pts this week".
2. **Fire events**: a count. Footnote "None in the last 7 days", or the time of the last one.
3. **Disablements**: a count. Footnote "Longest {duration} · {N with no cover} no cover logged".
4. **Open faults**: a count. Footnote shows the fault's short name, or "N open".
5. **Power**: "Normal" (green) or "Mains fail" / "On battery" (red). Footnote gives the detail. If the panel doesn't report power, take it from the latest log entry. If there's no data, show "Not tracked".

### 3. Two columns

Same structure as CCTV:
- Left column: `flex: 999 1 600px`
- Right column: `flex: 1 1 340px`
- They stack on mobile.

**Left column, card 1: "Active disablements"**

- Count pill, and the subtitle "Areas without detection — each needs cover in place".
- Table columns:

| Column | Content |
|---|---|
| Zone / devices | Zone name (600 weight), with the scope underneath in 12px muted (e.g. "Part disablement · detector heads") |
| Disabled for | Live duration in mono, with the start date and time underneath |
| Reason | The disablement note |
| Cover in place | If cover is recorded: chips such as "Fire patrols". If not: a dashed orange "+ Record cover" button that opens the drawer in a cover-only edit mode |
| Impact | e.g. `−5` |
| (actions) | **Re-enable** button. It creates a Re-enabled entry for that zone and gives the health back |

- **Footer hint.** Show it only when two or more active disablements have similar reasons. A keyword match on the notes (e.g. "weather", "false alarm") is enough. Example: "Same cause on both — weather-exposed heads. Worth one contractor visit for both zones."
- **Empty state:** "No disablements. Full detection coverage."

**Left column, card 2: "Open faults"**

- One row per open fault:
  - title, a Fault tag and the note
  - meta line: "Open {duration} · since {time} · {name} · health −3 until {time}"
  - **Add update** and **Mark fixed** buttons
- **Empty state:** "No open faults."

**Right column**

- **Weekly alarm test card:**
  - Tag: "Not logged" (amber) or "Done" (green) for the current week, Monday to Sunday.
  - One instruction line: "Test one manual call point, rotating through them each week, and log which one."
  - Two small stat boxes: Last test (date) and Next call point (the next MCP reference in rotation).
  - A full-width **Log weekly test** button.
  - If no call-point list exists, hide the "Next call point" box and ask me whether to add one.
- **Health, last 7 days card:**
  - The same chart component as CCTV.
  - **Also:** if an active fault's 24-hour impact will expire in the future, draw a dashed line from now to the projected value, with the caption "Dashed: back to N% at HH:MM if nothing else happens."

### 4. Activity log

- Same component as CCTV.
- Filter chips: **All, Fire, Fault, Disablement, Re-enabled, Event mode, Test**, each with a count.
- Table columns:
  - Time
  - Type
  - Zone & note
  - Logged by
  - Health (`from → to` with the change underneath)
  - Edit/delete
- Empty state: "No entries of this type in the selected period."

### 5. Remove

- The "Recent reports" card. It duplicates the log.
- The old Health card list, which is replaced by the two tables.

---

## "Log a fire panel change" drawer (`FireReport.dc.html`)

- Use the same `ReportDrawer` shell as CCTV: 560px wide, full width on mobile.
- Title: "Log a fire panel change".
- Subtitle: "Goes in the fire log and updates panel health."

### Fields

1. **What happened?** A 3×2 group of toggle cards, `button[aria-pressed]`, each at least 64px tall, using the tone colours when selected:

| Card | Hint |
|---|---|
| Fire / alarm | "Activation · −5" |
| Fault | "Panel or device · −3" |
| Disablement | "Detection off · −5" |
| Re-enable | "Gives it back" |
| Event mode | "Haze / smoke" |
| Weekly test | "Call point" |

   If the panel is opened from **Log weekly test**, **Re-enable** or **+ Record cover**, preselect the matching type.

2. **Zone.** A select listing the panel's zones from the existing data. Include a "Whole panel" option.
   - For **Re-enable**, only show zones that are currently disabled.

3. **Fields that depend on the type** (show or hide them conditionally):

   - **Disablement**
     - *What's disabled*: Part of zone — specific detector heads / Whole zone / Sounders only / Outputs / cause & effect.
     - An orange box titled **Cover while disabled**, containing:
       - multi-select chips: Fire patrols, Fire watch, Area closed / staffed, Other
       - **Planned re-enable** (date and time)
       - **Authorised by** (name, required)
   - **Fire / alarm**
     - *Outcome*: False alarm — equipment / False alarm — haze / smoke / False alarm — malicious / Real fire.
     - *Evacuation*: None / Zone only / Full site.
     - Checkbox: "Fire service attended".
   - **Event mode**
     - Event name.
     - "Back to normal mode by" (date and time).
     - Hint: "Shown on the page until someone logs it back to normal mode."
     - While Event mode is on, show it in the header status line. Logging the end needs either an "End event mode" action on the page or the same type with an "Ended" toggle. Pick whichever fits the data model.
   - **Weekly test**
     - Call point reference (required).
     - Result: Pass / Fail. A Fail should offer to also log a Fault.
   - **Fault** and **Re-enable**: no extra fields.

4. **Time.** Date and time, defaulting to now.
5. **Reason / notes.** Textarea. Required for Disablement and Fault.
6. **Contractor box.** The same component as CCTV:
   - "Fire alarm contractor notified" checkbox
   - contractor name
   - job reference (optional)

### Footer

- Left: a live health preview, e.g. "Health 87% → 82%", calculated with the real rules.
- Right: **Cancel** and **Save to log**.

### Validation

- A type and a zone are always required.
- Disablement needs a reason and an authoriser. Allow saving with no cover selected, but show the confirmation: "No cover recorded — save anyway?"

### On save

- Close the drawer and show a toast.
- Update the header status, the KPIs, both tables, the chart and the log without reloading the page.

---

## Data changes (confirm with me before migrating)

Add these fields to the fire log entry, or to a linked "disablement" or "fault" record:

| Applies to | Fields |
|---|---|
| Disablement | `disablementScope`, `coverMeasures: string[]`, `plannedReenableAt`, `authorisedBy` |
| Fire | `outcome`, `evacuation`, `fireServiceAttended: boolean` |
| Event mode | `eventName`, `eventModeEndsAt`, `eventModeEndedAt` |
| Weekly test | `callPointRef`, `testResult` |
| All entries | `contractorNotified`, `contractorName`, `jobReference` |
| Linking | `recordId`, which ties a Disablement to its Re-enable and a Fault to its updates and fix |

- Add a call-point list (reference and location) if one doesn't exist. Ask me first.
- Existing entries without these fields must still display correctly.

## Behaviour to raise with me (don't change on your own)

- **Faults stop counting after 24 hours.** Right now a fault stops affecting health after 24 hours even if it isn't fixed. Propose an option to keep it counting until someone marks it **fixed**, and show me how it would work before changing it.
- **Stale disablements with no cover.** Propose a warning, and optionally an extra health penalty, when a disablement has been active for more than X hours with no cover recorded.

## Accessibility and responsiveness

- Use real `<button>`, `<label>` and `<input>` elements.
- Icon-only buttons need an `aria-label`.
- Text contrast must be at least 4.5:1.
- Main actions need touch targets of at least 44px.
- At 390px wide:
  - header actions wrap
  - KPI tiles drop to 1–2 columns
  - the two columns stack
  - tables scroll inside their cards
  - the drawer goes full width

## Done when

- The page matches the reference files at 1440px and works at 390px.
- The CCTV and Fire pages are built from the same shared components. Only the config differs.
- All existing actions still work: logging every type, export, and editing and deleting entries.
- Health numbers match the existing rules.
- The new drawer creates and links records correctly.
- The old illustration and panel components aren't imported anywhere.
