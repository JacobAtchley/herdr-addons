import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, checking, run, openOverlay, theme, window, shared, setShared, layout, settings, exec, notify, playSound, appHome } from "herdr";
import { readFile, exists } from "fs/promises";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";


// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;

// The orchestrator daemon (mods/orch): polled for approvals so a new plan or
// permission ask notifies here even with its dialog closed.
// orchestrator.url in addons.json (herdr-addons README), read before each poll.
async function orchBase() {
  try {
    const u = JSON.parse(await readFile(`${appHome()}/addons.json`, "utf8"))?.orchestrator?.url;
    if (u) return String(u).replace(/\/+$/, "");
  } catch { /* defaults */ }
  return "http://127.0.0.1:8490";
}
const ORCH_POLL_MS = 15000;
const ADO_FEED_POLL_MS = 180000;
async function orchGet(path) {
  const r = await exec("curl", ["-q", "--noproxy", "*", "-sf", "-m", "10", (await orchBase()) + path]);
  if (r.code !== 0) throw new Error("orchestrator unreachable");
  return JSON.parse(r.stdout);
}

// Room the addon buttons take in the bar: with labels, and as icons only.
const TOOLS_LABELS = 5 * 6 + 72 + 62 + 124 + 86 + 64;
const TOOLS_ICONS = 5 * 6 + 4 * 46 + 30;

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.orchSeen = new Set(JSON.parse(localStorage.getItem("orch.seen") ?? "[]"));
    this.orchWaiting = 0;
    if (checking()) return;
    this.pollOrch(cx);
    cx.timer.every(ORCH_POLL_MS, (cx) => this.pollOrch(cx));
    this.pollFeed(cx);
    cx.timer.every(ADO_FEED_POLL_MS, (cx) => this.pollFeed(cx));
  }

  // ADO feed (mods/ado-feed): a background sync that announces new items once
  // (--notify) with one summary popup, and keeps the ADO button's count. Any
  // failure (not installed, ado-standup missing, no marker, fatal, error) is silent.
  pollFeed(cx) {
    if (this.feedBusy) return;
    this.feedBusy = true;
    cx.spawn(async (cx) => {
      try {
        const home = appHome();
        const py = `${home}/mods/ado-feed/feed.py`;
        if (!(await exists(py))) return;
        const out = await exec("python3", ["-I", py, "--home", home, "sync", "--notify"]);
        const i = (out.stdout ?? "").indexOf("@@ADO-FEED@@");
        if (i < 0) return;
        const r = JSON.parse(out.stdout.slice(i + "@@ADO-FEED@@".length).trim());
        // a failed run (fatal, error, no count) keeps the last count and posts nothing
        if (!r || r.fatal || r.error || typeof r.open !== "number") return;
        setShared("ado.feed.count", r.open);
        if (r.summary) {
          notify({ title: r.summary.title, body: r.summary.body, level: "info", timeout: 15000, action: { name: "mod.open", args: { name: "ado-feed" } } });
        }
      } catch { /* keep the last count, no popup */ } finally {
        this.feedBusy = false;
        cx.notify();
      }
    });
  }

  // Plans waiting for approval and agents halted on a permission. Each new one
  // posts a notification (click: the Approvals tab) and plays the blocked sound.
  pollOrch(cx) {
    if (this.orchBusy) return;
    this.orchBusy = true;
    cx.spawn(async (cx) => {
      try {
        const [ap, ss, inbox] = await Promise.all([orchGet("/v1/approvals"), orchGet("/v1/sessions"), orchGet("/v1/pr-inbox").catch(() => null)]);
        const plans = ap?.pending_approvals ?? [];
        const sessions = ss?.sessions ?? [];
        const asks = sessions.filter((s) => s.awaiting_permission);
        const items = [
          ...plans.map((a) => ({ key: `plan:${a.item_id}:${a.planned_revision ?? ""}`, title: "Plan waiting for approval", body: `${a.item_id} · ${a.title ?? ""}` })),
          ...asks.map((s) => ({ key: `ask:${s.session_id}:${s.permission_title}:${s.permission_tool_input}`, title: "Agent needs a permission", body: `${s.workflow_id ?? ""} · ${s.permission_title || "tool call"}` })),
        ];
        const fresh = items.filter((i) => !this.orchSeen.has(i.key));
        for (const i of fresh.slice(0, 3)) {
          notify({ title: i.title, body: i.body, level: "warning", timeout: 15000, action: { name: "mod.open", args: { name: "orch" } } });
        }
        if (fresh.length > 3) notify({ title: `${fresh.length - 3} more orchestrator approvals`, level: "warning", action: { name: "mod.open", args: { name: "orch" } } });
        if (fresh.length) { playSound("blocked"); setShared("orch.want", "approvals"); }
        this.orchSeen = new Set(items.map((i) => i.key));
        localStorage.setItem("orch.seen", JSON.stringify([...this.orchSeen]));
        this.orchWaiting = items.length;
        this.orchOnline = true;
        setShared("orch.counts", { sessions: sessions.length, approvals: items.length, prs: (inbox?.review_requests ?? []).filter((p) => p.needs_review).length });
      } catch {
        this.orchOnline = false;
      } finally {
        this.orchBusy = false;
        cx.notify();
      }
    });
  }

  // One addon button, drawn like the Files/Changes buttons: icon, label (or only
  // a tooltip when the bar is narrow), an optional count pill and chevron.
  toolButton(t, stop, { id, icon, label, tip, onClick, count = 0, lit = false, chevron = true, iconColor, labels }) {
    return h_flex().id(id).h(28).px(labels ? 9 : 7).gap(5).flex_none().items_center().rounded(7)
      .accessibility_label(label).tooltip(tip ?? label)
      .text_size(12.5).when(lit, el => el.bg(t.selected)).text_color(lit || count ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click(onClick)
      .child(svg(icon).size(14).when(Boolean(iconColor), el => el.text_color(iconColor)))
      .when(labels, el => el.child(label))
      .when(count > 0, el => el.child(div().px(5).rounded(8).bg(t.done).text_color(t.background).text_size(10.5).child(String(count))))
      .when(chevron && labels, el => el.child(svg("mods/tools-menu/chevron-down.svg").size(11)));
  }

  // Tools (mods/tools-menu), ADO (mods/ado-menu), Orchestrator (mods/orch-menu),
  // Datadog (mods/dd-menu) dropdowns and the Claude usage dialog (mods/cc-usage).
  toolButtons(t, stop, labels) {
    const ado = shared("ado.feed.count") ?? 0;
    const orch = this.orchWaiting ?? 0, offline = this.orchOnline === false;
    const b = opts => this.toolButton(t, stop, { ...opts, labels });
    return h_flex().ml(6).gap(6).flex_none().items_center()
      .child(b({ id: "tools-btn", icon: "mods/tools-menu/wrench.svg", label: "Tools",
        onClick: () => openOverlay({ mod: "tools-menu", kind: "popup", width: 300, height: 168 }) }))
      .child(b({ id: "ado-btn", icon: "mods/ado-menu/ado.svg", label: "ADO", count: ado,
        tip: ado ? `${ado} thing${ado > 1 ? "s" : ""} need${ado > 1 ? "" : "s"} you` : "Azure DevOps",
        onClick: () => openOverlay({ mod: "ado-menu", kind: "popup", width: 300, height: 270 }) }))
      .child(b({ id: "orch-btn", icon: "mods/orch-menu/wand.svg", label: "Orchestrator", count: orch,
        iconColor: orch ? t.done : offline ? t.dim : null,
        tip: offline ? "Orchestrator (offline)" : orch ? `${orch} waiting on your approval` : "Orchestrator",
        onClick: () => openOverlay({ mod: "orch-menu", kind: "popup", width: 300, height: 218 }) }))
      .child(b({ id: "dd-btn", icon: "mods/dd-menu/datadog.svg", label: "Datadog",
        onClick: () => openOverlay({ mod: "dd-menu", kind: "popup", width: 300, height: 62 }) }))
      .child(b({ id: "cc-usage-btn", icon: "mods/cc-usage/gauge.svg", label: "Usage", tip: "Claude usage (⌘⇧U)",
        lit: shared("cc-usage.open") === true, chevron: false,
        onClick: () => run("mod.open", { name: "cc-usage" }) }));
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const roomAll = rowWidth - left - right - restore - captionWidth - 28;
    // The addon buttons give up their labels before the panels or the active tab lose room.
    const toolLabels = roomAll >= 110 + TOOLS_LABELS + 150;
    const tabRoom = roomAll - (toolLabels ? TOOLS_LABELS : TOOLS_ICONS);
    // Keep room for the active tab before giving any of it to the panels.
    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);
    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/my-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    this.syncPanel(space, panel, body, enabled, cx);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(label).when(!panelLabels, el => el.tooltip(label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx)).child(svg(icon).size(14)).when(panelLabels, el => el.child(label));
    };
    const windowIcon = name => svg(`mods/my-tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .child(this.toolButtons(t, stop, toolLabels))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
