import { Plugin, debounce } from "obsidian";

const HEADER_WIDTH = 32;
const MIN_PANE_WIDTH = 150;
const STORAGE_COLLAPSED = "pm-collapsed-panes";
const STORAGE_PINNED = "pm-pinned-panes";
const STORAGE_WIDTHS = "pm-pane-widths";

export default class PaneManagerPlugin extends Plugin {
  private resizeObs: ResizeObserver | null = null;
  private mutationObs: MutationObserver | null = null;
  private handlers = new Map<HTMLElement, (e: MouseEvent) => void>();
  private pinnedWidths = new Map<string, number>();
  private applying = false;
  private recalcDebounced: () => void;

  async onload() {
    this.recalcDebounced = debounce(() => this.applyLayout(), 100, true);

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
      if (leaf) this.toggle(leaf.containerEl);
    }});

    this.addCommand({ id: "collapse-others", name: "Collapse all except active", callback: () => {
      this.forLeaves((leaf) => {
        if (!leaf.hasClass("mod-active") && !leaf.hasClass("pm-pinned")) leaf.addClass("pm-collapsed");
      });
      this.applyAndSave();
      this.enforce(1000);
    }});

    this.addCommand({ id: "expand-all", name: "Expand all panes", callback: () => {
      this.forLeaves((leaf) => leaf.removeClass("pm-collapsed"));
      this.applyAndSave();
      this.enforce(1000);
    }});

    this.addCommand({ id: "toggle-pin", name: "Toggle pin active pane width", callback: () => {
      const leaf = this.app.workspace.activeLeaf;
      if (leaf) this.togglePin(leaf.containerEl);
    }});
  }

  onunload() {
    document.querySelectorAll(".pm-collapsed, .pm-pinned").forEach((el) => {
      el.removeClass("pm-collapsed", "pm-pinned");
      const s = (el as HTMLElement).style;
      ["flex", "width", "min-width", "max-width"].forEach((p) => s.removeProperty(p));
    });
    document.querySelectorAll(".pm-pin-btn, .pm-resize-handle").forEach((el) => el.remove());
    this.resizeObs?.disconnect();
    this.mutationObs?.disconnect();
    this.handlers.forEach((h, el) => el.removeEventListener("click", h, true));
    this.handlers.clear();
  }

  // ---- Setup ----

  private setup() {
    this.attachClicks();
    const c = this.container();
    if (!c) return;
    if (!this.resizeObs) {
      let lastW = 0;
      this.resizeObs = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width || 0;
        if (Math.abs(w - lastW) < 2) return; // ignore sub-pixel changes
        lastW = w;
        this.recalcDebounced();
      });
      this.resizeObs.observe(c);
    }
    if (!this.mutationObs) {
      this.mutationObs = new MutationObserver((muts) => {
        if (this.applying) return;
        if (muts.some((m) => m.attributeName === "style" && (m.target as HTMLElement).hasClass?.("pm-collapsed"))) {
          this.recalcDebounced();
        }
      });
      this.mutationObs.observe(c, { attributes: true, attributeFilter: ["style"], subtree: true });
    }
  }

  private attachClicks() {
    const c = this.container();
    if (!c) return;
    const leaves = this.leaves(c);
    const headers = this.headers(c);

    headers.forEach((header, i) => {
      if (this.handlers.has(header) || i >= leaves.length) return;
      const leaf = leaves[i];

      let clickTimer: ReturnType<typeof setTimeout> | null = null;

      const handler = (e: MouseEvent) => {
        const t = e.target as HTMLElement;
        if (t.closest(".workspace-tab-header-inner-close-button, .pm-pin-btn")) return;

        if (!leaf.hasClass("pm-collapsed")) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }

        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; return; }
        clickTimer = setTimeout(() => {
          clickTimer = null;
          this.toggle(leaf);
        }, 200);
      };

      header.addEventListener("click", handler, true);
      this.handlers.set(header, handler);

      // Double-click: expand only this pane, collapse all others
      const dblHandler = (e: MouseEvent) => {
        const t = e.target as HTMLElement;
        if (t.closest(".workspace-tab-header-inner-close-button, .pm-pin-btn")) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
        const allLeaves = this.leaves(this.container()!);
        allLeaves.forEach((l) => {
          if (l === leaf) { l.removeClass("pm-collapsed"); }
          else if (!l.hasClass("pm-pinned")) { l.addClass("pm-collapsed"); }
        });
        this.applyAndSave();
        this.enforce(1000);
      };
      header.addEventListener("dblclick", dblHandler, true);

      this.addPinBtn(leaf, header);
      this.addResizeHandle(leaf);
    });
  }

  // ---- Collapse ----

  private toggle(el: HTMLElement) {
    el.toggleClass("pm-collapsed", !el.hasClass("pm-collapsed"));
    this.applyAndSave();
    this.enforce(1000);
  }

  // ---- Pin ----

  private togglePin(el: HTMLElement) {
    if (el.hasClass("pm-collapsed")) return;
    const id = this.leafId(el);
    if (!id) return;

    if (el.hasClass("pm-pinned")) {
      el.removeClass("pm-pinned");
      this.pinnedWidths.delete(id);
    } else {
      el.addClass("pm-pinned");
      this.pinnedWidths.set(id, el.offsetWidth);
    }
    this.applyAndSave();
  }

  private addPinBtn(leaf: HTMLElement, header: HTMLElement) {
    if (header.querySelector(".pm-pin-btn")) return;
    const iconContainer = header.querySelector(".workspace-tab-header-inner-icon");
    if (!iconContainer) return;
    const btn = document.createElement("div");
    btn.className = "pm-pin-btn";
    btn.setAttribute("aria-label", "Pin pane width");
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="7" width="22" height="10" rx="1"/><line x1="5" y1="7" x2="5" y2="11"/><line x1="9" y1="7" x2="9" y2="10"/><line x1="13" y1="7" x2="13" y2="11"/><line x1="17" y1="7" x2="17" y2="10"/></svg>`;
    btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.togglePin(leaf); });
    iconContainer.appendChild(btn);
  }

  // ---- Resize ----

  private addResizeHandle(leaf: HTMLElement) {
    if (leaf.querySelector(".pm-resize-handle")) return;
    const handle = document.createElement("div");
    handle.className = "pm-resize-handle";

    let startX = 0;
    let startW = 0;

    const onMove = (e: MouseEvent) => {
      const newW = Math.max(MIN_PANE_WIDTH, startW + (e.clientX - startX));
      leaf.style.setProperty("width", `${newW}px`, "important");
      leaf.style.setProperty("min-width", `${newW}px`, "important");
      leaf.style.setProperty("max-width", `${newW}px`, "important");
      leaf.style.setProperty("flex", `0 0 ${newW}px`, "important");
    };

    const onUp = (e: MouseEvent) => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.removeClass("pm-resizing");
      handle.removeClass("pm-resize-active");

      const finalW = leaf.offsetWidth;
      const id = this.leafId(leaf);
      if (id) {
        // Auto-pin when resized
        if (!leaf.hasClass("pm-pinned")) {
          leaf.addClass("pm-pinned");
        }
        this.pinnedWidths.set(id, finalW);
        this.applyAndSave();
      }
    };

    handle.addEventListener("mousedown", (e: MouseEvent) => {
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

  private applyLayout() {
    if (this.applying) return;
    this.applying = true;

    const c = this.container();
    if (!c) { this.applying = false; return; }

    const leaves = this.leaves(c);
    if (!leaves.length) { this.applying = false; return; }

    const totalHeaders = leaves.length * HEADER_WIDTH;
    let pinnedTotal = 0;
    let autoCount = 0;

    leaves.forEach((leaf) => {
      if (leaf.hasClass("pm-collapsed")) return;
      const id = this.leafId(leaf);
      if (id && this.pinnedWidths.has(id)) { pinnedTotal += this.pinnedWidths.get(id)!; }
      else { autoCount++; }
    });

    const remaining = c.clientWidth - totalHeaders - pinnedTotal;
    const autoW = autoCount > 0 ? Math.max(MIN_PANE_WIDTH, Math.floor(remaining / autoCount)) : 0;
    const headers = this.headers(c);

    leaves.forEach((leaf, i) => {
      const collapsed = leaf.hasClass("pm-collapsed");
      const id = this.leafId(leaf);
      const pinned = !collapsed && id && this.pinnedWidths.has(id);
      const w = collapsed ? 0 : pinned ? this.pinnedWidths.get(id!)! : autoW;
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

    // Update pin button states
    leaves.forEach((leaf, i) => {
      if (i < headers.length) {
        const btn = headers[i].querySelector(".pm-pin-btn");
        if (btn) btn.toggleClass("pm-pin-active", leaf.hasClass("pm-pinned"));
      }
    });

    // Mark last collapsed header for right border
    headers.forEach((h) => h.removeClass("pm-last-collapsed"));
    for (let i = leaves.length - 1; i >= 0; i--) {
      if (leaves[i].hasClass("pm-collapsed")) {
        // Check if the next leaf is expanded (or this is the last leaf)
        const nextExpanded = i === leaves.length - 1 || !leaves[i + 1].hasClass("pm-collapsed");
        if (nextExpanded && i < headers.length) {
          headers[i].addClass("pm-last-collapsed");
        }
      }
    }

    setTimeout(() => { this.applying = false; }, 50);
  }

  private enforceTimer: ReturnType<typeof setTimeout> | null = null;
  private enforce(ms: number) {
    // Apply a few times with decreasing frequency instead of every frame
    if (this.enforceTimer) clearTimeout(this.enforceTimer);
    const times = [0, 50, 150, 300];
    times.forEach((delay) => {
      if (delay <= ms) setTimeout(() => this.applyLayout(), delay);
    });
    // Final apply at the end
    this.enforceTimer = setTimeout(() => { this.applyLayout(); this.enforceTimer = null; }, ms);
  }

  private applyAndSave() { this.applyLayout(); this.saveState(); }

  // ---- Persistence ----

  private saveState() {
    const collapsed: string[] = [];
    document.querySelectorAll(".pm-collapsed").forEach((el) => {
      const id = this.leafId(el as HTMLElement);
      if (id) collapsed.push(id);
    });
    localStorage.setItem(STORAGE_COLLAPSED, JSON.stringify(collapsed));

    const pinned: Record<string, number> = {};
    this.pinnedWidths.forEach((w, id) => { pinned[id] = w; });
    localStorage.setItem(STORAGE_PINNED, JSON.stringify(pinned));
  }

  private restoreState() {
    const c = this.container();
    if (!c) return;

    try {
      const collapsed = JSON.parse(localStorage.getItem(STORAGE_COLLAPSED) || "[]") as string[];
      this.leaves(c).forEach((leaf) => {
        const id = this.leafId(leaf);
        if (id && collapsed.includes(id)) leaf.addClass("pm-collapsed");
      });
    } catch {}

    try {
      const pinned = JSON.parse(localStorage.getItem(STORAGE_PINNED) || "{}") as Record<string, number>;
      this.leaves(c).forEach((leaf) => {
        const id = this.leafId(leaf);
        if (id && pinned[id]) { leaf.addClass("pm-pinned"); this.pinnedWidths.set(id, pinned[id]); }
      });
    } catch {}
  }

  // ---- Helpers ----

  private container(): HTMLElement | null {
    return document.querySelector(".workspace-tabs.mod-stacked .workspace-tab-container") as HTMLElement ||
           document.querySelector(".mod-root .workspace-tabs .workspace-tab-container") as HTMLElement;
  }

  private leaves(c: HTMLElement) { return Array.from(c.querySelectorAll(":scope > .workspace-leaf")) as HTMLElement[]; }
  private headers(c: HTMLElement) { return Array.from(c.querySelectorAll(":scope > .workspace-tab-header")) as HTMLElement[]; }

  private forLeaves(fn: (leaf: HTMLElement) => void) {
    const c = this.container();
    if (c) this.leaves(c).forEach(fn);
  }

  private leafId(el: HTMLElement): string | null {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.containerEl === el || leaf.containerEl.contains(el) || el.contains(leaf.containerEl)) {
        return (leaf as any).id || null;
      }
    }
    return null;
  }

  private filePath(el: HTMLElement): string | null {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.containerEl === el || leaf.containerEl.contains(el) || el.contains(leaf.containerEl)) {
        return (leaf.view as any)?.file?.path || null;
      }
    }
    return el.querySelector(".workspace-tab-header-inner-title")?.textContent || null;
  }
}
