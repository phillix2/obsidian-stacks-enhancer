"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => PaneManagerPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var HEADER_WIDTH = 32;
var MIN_PANE_WIDTH = 150;
var STORAGE_COLLAPSED = "pm-collapsed-panes";
var STORAGE_PINNED = "pm-pinned-panes";
var PaneManagerPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.resizeObs = null;
    this.mutationObs = null;
    this.handlers = /* @__PURE__ */ new Map();
    this.pinnedWidths = /* @__PURE__ */ new Map();
    this.applying = false;
  }
  async onload() {
    this.recalcDebounced = (0, import_obsidian.debounce)(() => this.applyLayout(), 100, true);
    this.app.workspace.onLayoutReady(() => {
      this.restoreState();
      this.setup();
      this.applyLayout();
    });
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.attachClicks();
        this.recalcDebounced();
        this.enforce(500);
      })
    );
    this.addCommand({ id: "toggle-collapse", name: "Toggle collapse active pane", callback: () => {
      const leaf = this.app.workspace.activeLeaf;
      if (leaf)
        this.toggle(leaf.containerEl);
    } });
    this.addCommand({ id: "collapse-others", name: "Collapse all except active", callback: () => {
      this.forLeaves((leaf) => {
        if (!leaf.hasClass("mod-active") && !leaf.hasClass("pm-pinned"))
          leaf.addClass("pm-collapsed");
      });
      this.applyAndSave();
      this.enforce(1e3);
    } });
    this.addCommand({ id: "expand-all", name: "Expand all panes", callback: () => {
      this.forLeaves((leaf) => leaf.removeClass("pm-collapsed"));
      this.applyAndSave();
      this.enforce(1e3);
    } });
    this.addCommand({ id: "toggle-pin", name: "Toggle pin active pane width", callback: () => {
      const leaf = this.app.workspace.activeLeaf;
      if (leaf)
        this.togglePin(leaf.containerEl);
    } });
  }
  onunload() {
    var _a, _b;
    document.querySelectorAll(".pm-collapsed, .pm-pinned").forEach((el) => {
      el.removeClass("pm-collapsed", "pm-pinned");
      const s = el.style;
      ["flex", "width", "min-width", "max-width"].forEach((p) => s.removeProperty(p));
    });
    document.querySelectorAll(".pm-pin-btn, .pm-resize-handle").forEach((el) => el.remove());
    (_a = this.resizeObs) == null ? void 0 : _a.disconnect();
    (_b = this.mutationObs) == null ? void 0 : _b.disconnect();
    this.handlers.forEach((h, el) => el.removeEventListener("click", h, true));
    this.handlers.clear();
  }
  // ---- Setup ----
  setup() {
    this.attachClicks();
    const c = this.container();
    if (!c)
      return;
    if (!this.resizeObs) {
      this.resizeObs = new ResizeObserver(() => this.recalcDebounced());
      this.resizeObs.observe(c);
    }
    if (!this.mutationObs) {
      this.mutationObs = new MutationObserver((muts) => {
        if (this.applying)
          return;
        if (muts.some((m) => {
          var _a, _b;
          return m.attributeName === "style" && ((_b = (_a = m.target).hasClass) == null ? void 0 : _b.call(_a, "pm-collapsed"));
        })) {
          this.recalcDebounced();
        }
      });
      this.mutationObs.observe(c, { attributes: true, attributeFilter: ["style"], subtree: true });
    }
  }
  attachClicks() {
    const c = this.container();
    if (!c)
      return;
    const leaves = this.leaves(c);
    const headers = this.headers(c);
    headers.forEach((header, i) => {
      if (this.handlers.has(header) || i >= leaves.length)
        return;
      const leaf = leaves[i];
      let clickTimer = null;
      const handler = (e) => {
        const t = e.target;
        if (t.closest(".workspace-tab-header-inner-close-button, .pm-pin-btn"))
          return;
        if (!leaf.hasClass("pm-collapsed")) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }
        if (clickTimer) {
          clearTimeout(clickTimer);
          clickTimer = null;
          return;
        }
        clickTimer = setTimeout(() => {
          clickTimer = null;
          this.toggle(leaf);
        }, 200);
      };
      header.addEventListener("click", handler, true);
      this.handlers.set(header, handler);
      const dblHandler = (e) => {
        const t = e.target;
        if (t.closest(".workspace-tab-header-inner-close-button, .pm-pin-btn"))
          return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (clickTimer) {
          clearTimeout(clickTimer);
          clickTimer = null;
        }
        const allLeaves = this.leaves(this.container());
        allLeaves.forEach((l) => {
          if (l === leaf) {
            l.removeClass("pm-collapsed");
          } else if (!l.hasClass("pm-pinned")) {
            l.addClass("pm-collapsed");
          }
        });
        this.applyAndSave();
        this.enforce(1e3);
      };
      header.addEventListener("dblclick", dblHandler, true);
      this.addPinBtn(leaf, header);
      this.addResizeHandle(leaf);
    });
  }
  // ---- Collapse ----
  toggle(el) {
    el.toggleClass("pm-collapsed", !el.hasClass("pm-collapsed"));
    this.applyAndSave();
    this.enforce(1e3);
  }
  // ---- Pin ----
  togglePin(el) {
    if (el.hasClass("pm-collapsed"))
      return;
    const id = this.leafId(el);
    if (!id)
      return;
    if (el.hasClass("pm-pinned")) {
      el.removeClass("pm-pinned");
      this.pinnedWidths.delete(id);
    } else {
      el.addClass("pm-pinned");
      this.pinnedWidths.set(id, el.offsetWidth);
    }
    this.applyAndSave();
  }
  addPinBtn(leaf, header) {
    if (header.querySelector(".pm-pin-btn"))
      return;
    const iconContainer = header.querySelector(".workspace-tab-header-inner-icon");
    if (!iconContainer)
      return;
    const btn = document.createElement("div");
    btn.className = "pm-pin-btn";
    btn.setAttribute("aria-label", "Pin pane width");
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="7" width="22" height="10" rx="1"/><line x1="5" y1="7" x2="5" y2="11"/><line x1="9" y1="7" x2="9" y2="10"/><line x1="13" y1="7" x2="13" y2="11"/><line x1="17" y1="7" x2="17" y2="10"/></svg>`;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.togglePin(leaf);
    });
    iconContainer.appendChild(btn);
  }
  // ---- Resize ----
  addResizeHandle(leaf) {
    if (leaf.querySelector(".pm-resize-handle"))
      return;
    const handle = document.createElement("div");
    handle.className = "pm-resize-handle";
    let startX = 0;
    let startW = 0;
    const onMove = (e) => {
      const newW = Math.max(MIN_PANE_WIDTH, startW + (e.clientX - startX));
      leaf.style.setProperty("width", `${newW}px`, "important");
      leaf.style.setProperty("min-width", `${newW}px`, "important");
      leaf.style.setProperty("max-width", `${newW}px`, "important");
      leaf.style.setProperty("flex", `0 0 ${newW}px`, "important");
    };
    const onUp = (e) => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.removeClass("pm-resizing");
      handle.removeClass("pm-resize-active");
      const finalW = leaf.offsetWidth;
      const id = this.leafId(leaf);
      if (id) {
        if (!leaf.hasClass("pm-pinned")) {
          leaf.addClass("pm-pinned");
        }
        this.pinnedWidths.set(id, finalW);
        this.applyAndSave();
      }
    };
    handle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      startX = e.clientX;
      startW = leaf.offsetWidth;
      document.body.addClass("pm-resizing");
      handle.addClass("pm-resize-active");
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
    leaf.appendChild(handle);
  }
  // ---- Layout ----
  applyLayout() {
    if (this.applying)
      return;
    this.applying = true;
    const c = this.container();
    if (!c) {
      this.applying = false;
      return;
    }
    const leaves = this.leaves(c);
    if (!leaves.length) {
      this.applying = false;
      return;
    }
    const totalHeaders = leaves.length * HEADER_WIDTH;
    let pinnedTotal = 0;
    let autoCount = 0;
    leaves.forEach((leaf) => {
      if (leaf.hasClass("pm-collapsed"))
        return;
      const id = this.leafId(leaf);
      if (id && this.pinnedWidths.has(id)) {
        pinnedTotal += this.pinnedWidths.get(id);
      } else {
        autoCount++;
      }
    });
    const remaining = c.clientWidth - totalHeaders - pinnedTotal;
    const autoW = autoCount > 0 ? Math.max(MIN_PANE_WIDTH, Math.floor(remaining / autoCount)) : 0;
    const headers = this.headers(c);
    leaves.forEach((leaf, i) => {
      const collapsed = leaf.hasClass("pm-collapsed");
      const id = this.leafId(leaf);
      const pinned = !collapsed && id && this.pinnedWidths.has(id);
      const w = collapsed ? 0 : pinned ? this.pinnedWidths.get(id) : autoW;
      const s = leaf.style;
      s.setProperty("flex", `0 0 ${w}px`, "important");
      s.setProperty("width", `${w}px`, "important");
      s.setProperty("min-width", `${w}px`, "important");
      s.setProperty("max-width", `${w}px`, "important");
      s.setProperty("left", `${i * HEADER_WIDTH}px`, "important");
      if (i < headers.length) {
        headers[i].style.setProperty("left", `${i * HEADER_WIDTH}px`);
        headers[i].style.setProperty("right", `${(leaves.length - 1 - i) * HEADER_WIDTH}px`);
      }
    });
    leaves.forEach((leaf, i) => {
      if (i < headers.length) {
        const btn = headers[i].querySelector(".pm-pin-btn");
        if (btn)
          btn.toggleClass("pm-pin-active", leaf.hasClass("pm-pinned"));
      }
    });
    headers.forEach((h) => h.removeClass("pm-last-collapsed"));
    for (let i = leaves.length - 1; i >= 0; i--) {
      if (leaves[i].hasClass("pm-collapsed")) {
        const nextExpanded = i === leaves.length - 1 || !leaves[i + 1].hasClass("pm-collapsed");
        if (nextExpanded && i < headers.length) {
          headers[i].addClass("pm-last-collapsed");
        }
      }
    }
    setTimeout(() => {
      this.applying = false;
    }, 50);
  }
  enforce(ms) {
    const end = Date.now() + ms;
    const tick = () => {
      if (Date.now() > end)
        return;
      this.applyLayout();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  applyAndSave() {
    this.applyLayout();
    this.saveState();
  }
  // ---- Persistence ----
  saveState() {
    const collapsed = [];
    document.querySelectorAll(".pm-collapsed").forEach((el) => {
      const id = this.leafId(el);
      if (id)
        collapsed.push(id);
    });
    localStorage.setItem(STORAGE_COLLAPSED, JSON.stringify(collapsed));
    const pinned = {};
    this.pinnedWidths.forEach((w, id) => {
      pinned[id] = w;
    });
    localStorage.setItem(STORAGE_PINNED, JSON.stringify(pinned));
  }
  restoreState() {
    const c = this.container();
    if (!c)
      return;
    try {
      const collapsed = JSON.parse(localStorage.getItem(STORAGE_COLLAPSED) || "[]");
      this.leaves(c).forEach((leaf) => {
        const id = this.leafId(leaf);
        if (id && collapsed.includes(id))
          leaf.addClass("pm-collapsed");
      });
    } catch (e) {
    }
    try {
      const pinned = JSON.parse(localStorage.getItem(STORAGE_PINNED) || "{}");
      this.leaves(c).forEach((leaf) => {
        const id = this.leafId(leaf);
        if (id && pinned[id]) {
          leaf.addClass("pm-pinned");
          this.pinnedWidths.set(id, pinned[id]);
        }
      });
    } catch (e) {
    }
  }
  // ---- Helpers ----
  container() {
    return document.querySelector(".workspace-tabs.mod-stacked .workspace-tab-container") || document.querySelector(".mod-root .workspace-tabs .workspace-tab-container");
  }
  leaves(c) {
    return Array.from(c.querySelectorAll(":scope > .workspace-leaf"));
  }
  headers(c) {
    return Array.from(c.querySelectorAll(":scope > .workspace-tab-header"));
  }
  forLeaves(fn) {
    const c = this.container();
    if (c)
      this.leaves(c).forEach(fn);
  }
  leafId(el) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.containerEl === el || leaf.containerEl.contains(el) || el.contains(leaf.containerEl)) {
        return leaf.id || null;
      }
    }
    return null;
  }
  filePath(el) {
    var _a, _b, _c;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.containerEl === el || leaf.containerEl.contains(el) || el.contains(leaf.containerEl)) {
        return ((_b = (_a = leaf.view) == null ? void 0 : _a.file) == null ? void 0 : _b.path) || null;
      }
    }
    return ((_c = el.querySelector(".workspace-tab-header-inner-title")) == null ? void 0 : _c.textContent) || null;
  }
};
