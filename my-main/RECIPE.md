# My Main

herdr's main layout with a busier tab bar. The sidebar on the left lists spaces,
agents and the sessions running in a local agent orchestrator. The bar across the
top keeps herdr's tabs, then adds Tools, ADO, Orchestrator, Datadog and Usage
buttons that open dropdowns or dialogs from the other addons in this repo. When an
orchestrator plan or permission request starts waiting for you, a notification
pops up, the blocked sound plays and the Orchestrator button shows a count.

![My Main](preview.png)

## What you see

The window is herdr 0.1.20's `main` ("sheet" look): a row on `chrome`, no title
bar, the macOS traffic lights at (12, 16), terminals padded 6px x 18px. It keeps
`main`'s layout options (Settings > Look): Pane gaps, Sidebar button, Space marks
and Helpers.

**Sidebar** (left, 268px, not resizable; min 44, max 480), all herdr's shipped
`sheet-side` except the Orchestrator list, top to bottom:

- **Top**, 46px (`sheet-side` part `top`): search/run and the sidebar button. You
  can drag the window by it.
- **Spaces** (`part: spaces`), weight 1, min 90px.
- **Agents** (`part: agents`), weight 1, min 90px.
- **Orchestrator** (`orch-sidebar` from this repo's orchestrator addon), weight 0.7,
  min 90px: the orchestrator's running sessions.
- **Footer**, 32px (`part: foot`).

The lists are split by 1px `border` dividers that turn `accent` on hover and drag.

**Work area** (the rest of the width), top to bottom:

- **Tab bar**, 46px, mod `my-tabs` (herdr's `sheet-tabs` plus addon buttons); you
  can drag the window by it. From left to right:
  - **Show sidebar** button, only while the sidebar is hidden.
  - **Tabs**, 35px high, bottom-aligned, in a strip that scrolls sideways. The
    active tab is filled with the sheet color (`background`, or the program's own
    background when one full-screen program fills the sheet) and joins the sheet
    below through two 9px curved feet. Tab names follow the agent's live title when
    herdr named the tab. Zoomed, working, blocked and done tabs get an icon,
    spinner or dot; the active tab has a close X.
  - **+**, the new-tab menu.
  - **Files** and **Changes**, for each enabled side panel; lit (`selected`) while
    open. They drop to icons, then disappear, as the bar narrows.
  - **Tools**, **ADO**, **Orchestrator**, **Datadog**, **Usage**: 28px high, 9px side
    padding, 5px gap, 7px corners, 12.5px text in `muted`, a 14px icon before the
    label and an 11px chevron after it (Usage has no chevron). Hover fills `hover`.
    When the bar gets too narrow for their labels (about 560px of tab room) they
    shrink to icons with tooltips, before the panels or the active tab lose room.
    - ADO also shows a count pill (`done` fill, `background` text, 10.5px) while
      the feed (`shared("ado.feed.count")`) has open items; its text is then
      `foreground`. my-tabs runs `ado-feed/feed.py sync --notify` at startup and
      every 3 minutes, posting one summary popup per sync (click opens the Feed).
      Silent if ado-feed or ado-standup is missing or the sync fails; a failed sync
      keeps the last count.
    - Usage is lit (`selected` fill, `foreground` text) while its dialog is open.
    - Orchestrator: when approvals are waiting, its wand icon turns `done`, the label
      turns `foreground`, and a count pill follows. While the orchestrator can't be
      reached, the wand is `dim`.
  - **Window buttons** (minimize, maximize/restore, close), only on platforms where
    herdr asks for them (not macOS).
- **Body**: the **sheet**, one surface with 11px rounded corners and an 8px margin
  right (and left while the sidebar is hidden) and below:
  - **Main**: the active tab's panes with herdr's `sheet-pane` headers (32px,
    program background), 1px gaps, `accent` focus outline, a 0.15 veil on unfocused
    panes.
  - **Side panel**, hidden by default: 368px (min 280, max 900), a stack of the
    shipped `files` and `changes` (both `bare`), split from Main by a 1px `border`.

There is no status bar (herdr dropped it from `main`).

**Tools dropdown**: a 300 x 168 popup with 5px padding. Three rows (9px x 7px
padding, 10px gap, 6px corners, `hover` on hover): a 15px icon in `muted`, a title
in 12.5px `foreground` over a line in 11px `dim`, and the bound key on the right in
11px `dim` (like `⌘⇧G`; blank when nothing is bound).

| Row | Line under it | Icon | Opens |
|---|---|---|---|
| Git Glance | Status, diff, branches, stashes | git branch | `git-glance` |
| Git Glance in a pane | Beside the current terminal | split pane | `git-glance-pane` |
| Project Runner | Run a package.json script | play | `project-runner` |

## How it behaves

- **Tabs:** click selects. Drag one tab onto another to move it there. Double-click
  renames. Right-click opens herdr's `menu` popup (200px wide) for that tab. The
  close X closes the active tab. Scrolling the wheel over the bar switches tabs,
  one per notch (a touchpad swipe: one tab per ~60px, at most one every 100 ms).
- **+** opens the shipped `new-menu` popup (250 x 512).
- **Files** / **Changes** toggle the side panel on that view.
- **The side panel is remembered per space** (herdr's `sheet-tabs` logic):
  switching to a space restores that space's last panel; opening or closing it
  records the choice in localStorage `panels`.
- **The sidebar button** folds the sidebar to a rail or hides it, per the Sidebar
  button option; the width is remembered in shared `["sidebar.width", "my-main"]`.
- **Dropdowns** open as popups: Tools (300 x 168), ADO `ado-menu` (300 x 270),
  Orchestrator `orch-menu` (300 x 218), Datadog `dd-menu` (300 x 62). Picking a Tools
  row closes the popup and opens that mod.
- **Usage** opens or closes the `cc-usage` dialog. Tooltip: "Claude usage (⌘⇧U)".
- **Orchestrator poll**, on load and then every 15 s (skipped while one is still
  running):
  - It asks the orchestrator for pending plan approvals, sessions and the PR inbox.
    "Waiting" means plans waiting for approval plus sessions halted on a permission.
    The PR inbox only feeds the counts.
  - Each newly waiting item posts a `warning` notification for 15 s: "Plan waiting
    for approval" (`<item id> · <title>`) or "Agent needs a permission"
    (`<workflow id> · <permission title or "tool call">`). At most 3 are posted; past
    that, one more says "N more orchestrator approvals". Clicking any of them opens
    the `orch` dialog.
  - If anything new turned up, it plays the `blocked` sound and sets shared
    `orch.want` to `"approvals"`, so the `orch` dialog opens on its Approvals tab.
  - It always publishes shared `orch.counts` = `{sessions, approvals, prs}` (prs:
    review requests that still need your review). `orch-menu` shows these numbers.
  - The keys it has already announced persist in localStorage `orch.seen`, so a
    restart doesn't announce them again.
  - Badge tooltip: "N waiting on your approval", "Orchestrator" when nothing waits,
    "Orchestrator (offline)" when the last poll failed.

## Built from

- **`layouts/my-main.json`**, herdr 0.1.20's shipped `main` (`cloned_from:
  {name: main, version: 0.1.20}`, its `preview` dropped) with two changes:
  - `tabs` block: mod `my-tabs` instead of `sheet-tabs`.
  - `sidebar-lists` gets a third child: `orchestrator` block, mod `orch-sidebar`,
    `{weight 0.7}`, min 90.
  Everything else (`options`, `sheet`, `sheet-left-margin`, `sheet-right-margin`,
  `work-bottom`, `panel`/`panel-body`) is herdr's, ids unchanged; `my-tabs` relies
  on `sidebar`, `sheet-left-margin`, `panel` and `panel-body`.
- **`mods/my-tabs/`**, a copy of herdr's shipped `sheet-tabs` 0.1.20 (`main.js`,
  `sidebar.js`, `foot-left.svg`, `foot-right.svg`, asset paths rewritten to
  `mods/my-tabs/`) with the addon buttons and the two polls added. `mod.json`:
  `{"place": "none", "title": "Tabs", "cloned_from": {"name": "sheet-tabs", ...}}`.
  Polling is skipped under `herdr-app check` (`checking()`).
  - herdr: `spaces`, `panes`, `layout`, `window`, `settings`, `theme`, `shared`,
    `setShared`, `openOverlay`, `run`, `exec`, `notify`, `playSound`, `appHome`,
    `localStorage`, `cx.timer.every`, `cx.spawn`; `fs/promises` `readFile`.
  - Commands: `tab.select`, `tab.move`, `tab.rename`, `tab.close`, `tab.prev`,
    `tab.next`, `layout.select` (`stack: panel-body`), `layout.show` /
    `layout.hide` (`id: panel`), `mod.open`, `window.minimize`,
    `window.maximize`, `window.close`.
  - Reads shared `workspace.panels` (default `["files", "changes"]`) and
    `cc-usage.open` (set by `cc-usage`); writes `orch.counts` and `orch.want`.
  - Program: `curl -q --noproxy "*" -sf -m 10 <url>`. Endpoints on the
    orchestrator: `GET /v1/approvals` (`pending_approvals[]`: `item_id`,
    `planned_revision`, `title`), `GET /v1/sessions` (`sessions[]`: `session_id`,
    `workflow_id`, `awaiting_permission`, `permission_title`,
    `permission_tool_input`), `GET /v1/pr-inbox` (`review_requests[]` with
    `needs_review`; a failure here is ignored).
  - Setting: `orchestrator.url` from `~/.config/herdr-app/addons.json` (via
    `appHome()`), read before every poll, trailing slashes stripped; default
    `http://127.0.0.1:8490`.
  - Notification keys: `plan:<item_id>:<planned_revision>` and
    `ask:<session_id>:<permission_title>:<permission_tool_input>`, so a re-planned
    item or a new permission on the same session announces again.
  - Art: `win-min.svg`, `win-max.svg`, `win-restore.svg`, `win-close.svg` (16px,
    1px stroke, `currentColor`).
- **`mods/tools-menu/`**. `mod.json`:
  `{"place": "none", "title": "Tools", "overlay": {"kind": "popup", "width": 300, "height": 168}}`.
  - herdr: `props` (`overlay`, to close itself), `closeOverlay`, `run("mod.open")`,
    `theme`, `keys` (finds the binding whose action is `mod.open:<mod>` and draws it
    with ⌘ ⇧ ⌥ ⌃ glyphs).
  - Art (Lucide-style, 24px viewBox, 2px stroke, `currentColor`): `git.svg`,
    `pane.svg`, `play.svg` for the rows; `wrench.svg` and `chevron-down.svg` for
    the tab bar.
- **Shipped herdr mods it uses:** `sheet-side`, `sheet-pane`, `files`, `changes`,
  `new-menu`, `menu`. Icons borrowed: `mods/workspace-chrome/{spinner,plus,sidebar}.svg`,
  `mods/pane/{close,unzoom}.svg`, `mods/files/file.svg`, `mods/changes/changes.svg`.
- **Other addons in this repo it needs** (install them too):
  - `orchestrator`: `orch-sidebar` (in the layout), `orch-menu` (dropdown, and its
    `wand.svg` on the button), `orch` (opened by notifications).
  - `azure-devops`: `ado-menu` (dropdown, and its `ado.svg`).
  - `datadog`: `dd-menu` (dropdown, and its `datadog.svg`).
  - `cc-usage`: `cc-usage` (dialog, its `gauge.svg`, and the `cc-usage.open` flag).
- **Outside this repo:** `git-glance`, `git-glance-pane` and `project-runner` come
  from github.com/JacobAtchley/herdr-plugins.

## Watch out

- `my-tabs` loads icons from other mods' folders by path (`mods/orch-menu/wand.svg`,
  `mods/ado-menu/ado.svg`, `mods/dd-menu/datadog.svg`, `mods/cc-usage/gauge.svg`).
  A missing folder means a missing icon and a button that opens nothing. Drop the
  button if you don't install that addon.
- Every dropdown in the bar uses `mods/tools-menu/chevron-down.svg`, so
  `tools-menu` must be installed even if you don't want its menu.
- Copy mods into `~/.config/herdr-app/mods/`; don't symlink them. herdr won't load
  a mod's icons through a symlink.
- Buttons stop clicks on mouse-down (`cx.stop_propagation`) so the press doesn't
  reach the bar, which is a `window_drag` region.
- Tab dragging is done by hand: mouse-down remembers the tab, mouse-up on another
  tab runs `tab.move` to that tab's index + 1, and mouse-up anywhere else on the bar
  clears it.
- The panel memory has to wait out its own restore: right after it runs
  `layout.show`/`layout.hide`, the layout still shows the old state for a moment.
  The 1 s `pending` guard (herdr's) keeps it from recording that old state.
- `TOOLS_LABELS` / `TOOLS_ICONS` at the top of `my-tabs/main.js` are the widths the
  addon buttons take; change them when you add, drop or rename a button, or the
  active tab overflows.
- Popup sizes are set in two places: `openOverlay` in `my-tabs` and the dropdown's
  own `mod.json`. Keep them in step (Tools is 300 x 168, three rows).
- The orchestrator is optional. When it's unreachable, the poll fails quietly, the
  button stays usable and the tooltip says offline. The first run with an empty
  `orch.seen` announces everything already waiting (up to 3 + a summary).
- `my-tabs` and the layout are copies of herdr 0.1.20's `sheet-tabs` and `main`.
  They don't get herdr's later fixes. To take a new release: start from the shipped
  `layouts/main.json` and `mods/sheet-tabs/`, and reapply the changes listed under
  Built from (layout: two changes; my-tabs: imports, constants, polls,
  `toolButton`/`toolButtons`, `toolLabels` room, and the `toolButtons` child).
- No secrets: the orchestrator is called without auth. Its URL comes only from
  `addons.json`.

## Done when

- `herdr-app check` passes for `my-tabs` and `tools-menu`, and
  `layout.switch my-main` shows the 268px sidebar with Spaces, Agents and
  Orchestrator lists, the 46px tab bar and the rounded sheet.
- The bar shows tabs, +, Files, Changes, Tools, ADO, Orchestrator, Datadog and Usage, each
  with its icon; the four dropdowns open at the sizes above.
- Tools lists Git Glance, Git Glance in a pane and Project Runner with their bound
  keys, and clicking a row closes the popup and opens that mod.
- Clicking, dragging, double-clicking and right-clicking tabs select, move, rename
  and open the tab menu; the wheel switches tabs.
- Open Files in one space, switch to another space and back: each space keeps its
  own panel state.
- With an orchestrator at `orchestrator.url` and one pending plan, within 15 s a
  "Plan waiting for approval" notification appears, the blocked sound plays, the
  button shows a `1` badge, and clicking the notification opens `orch` on
  Approvals. Restarting herdr doesn't announce it again.
- With no orchestrator running, the button's tooltip reads "Orchestrator
  (offline)" and nothing else breaks.
- Opening the Usage dialog lights the Usage button; closing it un-lights it.
