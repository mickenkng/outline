import type { Node } from "prosemirror-model";
import {
  TableMap,
  TableView as ProsemirrorTableView,
} from "prosemirror-tables";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { TableLayout } from "../types";
import { HEADER_HEIGHT } from "../../constants";
import { isBrowser } from "../../utils/browser";

export class TableView extends ProsemirrorTableView {
  public constructor(
    public node: Node,
    public cellMinWidth: number
  ) {
    super(node, cellMinWidth);

    this.dom.removeChild(this.table);
    this.dom.classList.add(EditorStyleHelper.table);

    // Add an extra wrapper to enable scrolling
    this.scrollable = this.dom.appendChild(document.createElement("div"));
    this.scrollable.appendChild(this.table);
    this.scrollable.classList.add(EditorStyleHelper.tableScrollable);

    if (isBrowser) {
      this.scrollable.addEventListener("scroll", this.handleScroll, {
        passive: true,
      });
      this.scrollable.addEventListener(
        "mousedown",
        this.handleScrollableMouseDown
      );
      if (typeof ResizeObserver !== "undefined") {
        this.scrollableResizeObserver = new ResizeObserver(() => {
          this.updateClassList(this.node);
        });
        this.scrollableResizeObserver.observe(this.scrollable);
        this.scrollableResizeObserver.observe(this.table);
      }
    }

    this.updateClassList(node);

    // We need to wait for the next tick to ensure dom is rendered and scroll shadows are correct.
    if (isBrowser) {
      setTimeout(() => {
        if (this.dom) {
          this.updateClassList(node);
        }
      }, 0);
    }

    // Set up sticky header handling
    this.setupStickyHeader();
  }

  public destroy() {
    this.endScrollbarDrag();

    if (this.scrollable) {
      this.scrollable.removeEventListener("scroll", this.handleScroll);
      this.scrollable.removeEventListener(
        "mousedown",
        this.handleScrollableMouseDown
      );
    }

    this.scrollableResizeObserver?.disconnect();
    this.scrollableResizeObserver = null;
    this.cleanupStickyHeader();
  }

  public override update(node: Node) {
    this.updateClassList(node);
    return super.update(node);
  }

  public stopEvent(event: Event): boolean {
    if (this.isScrollingScrollbar) {
      return (
        event.type === "mousedown" ||
        event.type === "mousemove" ||
        event.type === "mouseup"
      );
    }

    if (
      event instanceof MouseEvent &&
      event.type === "mousedown" &&
      this.isScrollbarEvent(event)
    ) {
      return true;
    }

    return false;
  }

  public override ignoreMutation(record: MutationRecord): boolean {
    if (
      record.type === "attributes" &&
      record.target === this.dom &&
      (record.attributeName === "class" || record.attributeName === "style")
    ) {
      return true;
    }

    if (
      record.type === "attributes" &&
      record.target === this.scrollable &&
      record.attributeName === "data-scrolling"
    ) {
      return true;
    }

    const tbody = this.table.tBodies[0];
    if (
      tbody &&
      record.target === tbody &&
      ((record.type === "attributes" &&
        record.attributeName === "data-sorted") ||
        (record.type === "childList" && tbody.dataset.sorted === "true"))
    ) {
      return true;
    }

    return (
      record.type === "attributes" &&
      (record.target === this.table || this.colgroup.contains(record.target))
    );
  }

  private handleScroll = () => {
    this.updateClassList(this.node);
  };

  private isScrollbarEvent(event: MouseEvent): boolean {
    if (!this.scrollable || event.target !== this.scrollable) {
      return false;
    }

    const scrollbarHeight =
      this.scrollable.offsetHeight - this.scrollable.clientHeight;
    if (scrollbarHeight <= 0) {
      return false;
    }

    const rect = this.scrollable.getBoundingClientRect();
    return event.clientY >= rect.top + this.scrollable.clientHeight;
  }

  private handleScrollableMouseDown = (event: MouseEvent) => {
    if (!this.isScrollbarEvent(event)) {
      return;
    }

    // Let the browser handle native scrollbar dragging, but prevent ProseMirror
    // and surrounding text from starting a selection drag (notably in Firefox).
    event.stopPropagation();

    this.isScrollingScrollbar = true;
    this.scrollable?.setAttribute("data-scrolling", "true");
    document.body.classList.add(EditorStyleHelper.tableScrollbarDragging);

    window.addEventListener("mouseup", this.endScrollbarDrag, {
      capture: true,
    });
    window.addEventListener("blur", this.endScrollbarDrag);
  };

  private endScrollbarDrag = () => {
    if (!this.isScrollingScrollbar) {
      return;
    }

    this.isScrollingScrollbar = false;
    this.scrollable?.removeAttribute("data-scrolling");
    if (isBrowser) {
      document.body.classList.remove(EditorStyleHelper.tableScrollbarDragging);
      window.removeEventListener("mouseup", this.endScrollbarDrag, {
        capture: true,
      });
      window.removeEventListener("blur", this.endScrollbarDrag);
    }
  };

  private updateClassList(node: Node) {
    if (!isBrowser) {
      return;
    }

    this.dom.classList.toggle(
      EditorStyleHelper.tableFullWidth,
      node.attrs.layout === TableLayout.fullWidth
    );

    this.dom.classList.toggle(
      EditorStyleHelper.tableStickyColumn,
      this.hasHeaderColumn(node)
    );

    const shadowLeft = !!(this.scrollable && this.scrollable.scrollLeft > 0);
    const shadowRight = !!(
      this.scrollable &&
      this.scrollable.scrollWidth > this.scrollable.clientWidth &&
      this.scrollable.scrollLeft + this.scrollable.clientWidth <
        this.scrollable.scrollWidth - 1
    );

    if (shadowLeft !== this.lastShadowLeft) {
      this.lastShadowLeft = shadowLeft;
      this.dom.classList.toggle(EditorStyleHelper.tableShadowLeft, shadowLeft);
    }

    if (shadowRight !== this.lastShadowRight) {
      this.lastShadowRight = shadowRight;
      this.dom.classList.toggle(
        EditorStyleHelper.tableShadowRight,
        shadowRight
      );
    }

    if (this.scrollable) {
      const tableHeight = this.scrollable.clientHeight;
      const tableWidth = this.scrollable.clientWidth;
      const scrollbarHeight = Math.max(
        0,
        this.scrollable.offsetHeight - tableHeight
      );

      if (tableHeight !== this.lastTableHeight) {
        this.lastTableHeight = tableHeight;
        this.dom.style.setProperty("--table-height", `${tableHeight}px`);
      }
      if (tableWidth !== this.lastTableWidth) {
        this.lastTableWidth = tableWidth;
        this.dom.style.setProperty("--table-width", `${tableWidth}px`);
      }
      if (scrollbarHeight !== this.lastScrollbarHeight) {
        this.lastScrollbarHeight = scrollbarHeight;
        this.dom.style.setProperty(
          "--table-scrollbar-height",
          `${scrollbarHeight}px`
        );
      }
    } else {
      this.lastTableHeight = null;
      this.lastTableWidth = null;
      this.lastScrollbarHeight = null;
      this.dom.style.removeProperty("--table-height");
      this.dom.style.removeProperty("--table-width");
      this.dom.style.removeProperty("--table-scrollbar-height");
    }
  }

  /**
   * Whether every cell in the first column of the table is a header cell. Nodes
   * are immutable, so the answer is cached until the node itself changes.
   *
   * @param node the table node.
   * @returns true if the first column is a header column.
   */
  private hasHeaderColumn(node: Node) {
    if (node !== this.headerColumnNode) {
      const map = TableMap.get(node);

      this.headerColumnNode = node;
      this.headerColumn =
        map.width > 0 &&
        map.height > 0 &&
        map
          .cellsInRect({ left: 0, top: 0, right: 1, bottom: map.height })
          .every(
            (pos) => node.nodeAt(pos)?.type.spec.tableRole === "header_cell"
          );
    }

    return this.headerColumn;
  }

  private headerColumnNode: Node | null = null;

  private headerColumn = false;

  private scrollable: HTMLDivElement | null = null;

  private scrollableResizeObserver: ResizeObserver | null = null;

  private isScrollingScrollbar = false;

  private lastShadowLeft: boolean | null = null;

  private lastShadowRight: boolean | null = null;

  private lastTableHeight: number | null = null;

  private lastTableWidth: number | null = null;

  private lastScrollbarHeight: number | null = null;

  private stickyHeaderTimer: ReturnType<typeof setTimeout> | null = null;

  private scrollHandler: (() => void) | null = null;

  private resizeObserver: ResizeObserver | null = null;

  private supportsViewTimeline = false;

  /**
   * Sets up the scroll listener for sticky header behavior. Nested tables
   * (tables within another table) are excluded from sticky header behavior.
   */
  private setupStickyHeader() {
    if (!isBrowser) {
      return;
    }

    // Defer setup to ensure DOM is fully rendered
    this.stickyHeaderTimer = setTimeout(() => {
      this.stickyHeaderTimer = null;

      // Skip sticky header for nested tables
      if (this.dom.closest(`table .${EditorStyleHelper.table}`)) {
        return;
      }

      this.supportsViewTimeline =
        typeof CSS !== "undefined" &&
        CSS.supports("animation-timeline", "view()");

      // The animation in CSS needs the range in which the header row moves.
      if (this.supportsViewTimeline && typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => {
          this.updateStickyHeaderRange();
        });
        this.resizeObserver.observe(this.table);
      }

      this.scrollHandler = () => {
        this.updateStickyHeader();
      };

      // Use capture phase on document to catch all scroll events
      document.addEventListener("scroll", this.scrollHandler, {
        passive: true,
        capture: true,
      });

      // Initial update
      this.updateStickyHeader();
    }, 0);
  }

  /**
   * Cleans up the scroll listener and resets header styles.
   */
  private cleanupStickyHeader() {
    if (!isBrowser) {
      return;
    }

    if (this.stickyHeaderTimer !== null) {
      clearTimeout(this.stickyHeaderTimer);
      this.stickyHeaderTimer = null;
    }

    if (this.scrollHandler) {
      document.removeEventListener("scroll", this.scrollHandler, {
        capture: true,
      });
      this.scrollHandler = null;
    }

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    // Reset sticky header state
    this.dom.classList.remove(EditorStyleHelper.tableStickyHeader);
    this.dom.style.removeProperty("--sticky-scroll-offset");
    this.dom.style.removeProperty("--sticky-header-start");
    this.dom.style.removeProperty("--sticky-header-travel");
  }

  /**
   * Stores where the sticky animation starts, which is the top of the table in
   * the wrapper, and how far the header row can move down before it reaches
   * the bottom of the table.
   */
  private updateStickyHeaderRange() {
    const headerRow = this.table.querySelector("tr");
    const start =
      this.table.getBoundingClientRect().top -
      this.dom.getBoundingClientRect().top;
    const travel = headerRow
      ? this.table.offsetHeight - headerRow.offsetHeight
      : 0;

    this.dom.style.setProperty("--sticky-header-start", `${start}px`);
    this.dom.style.setProperty("--sticky-header-travel", `${travel}px`);
  }

  /**
   * Updates the sticky header state. When the browser supports scroll-driven
   * animations CSS moves the header row, otherwise the transform is set here.
   */
  private updateStickyHeader() {
    if (!isBrowser) {
      return;
    }

    const headerRow = this.table.querySelector("tr") as HTMLElement | null;
    if (!headerRow) {
      return;
    }

    const tableRect = this.table.getBoundingClientRect();
    const headerOffset = this.getHeaderOffset();

    // The animated header row stays at the bottom of the table when the table
    // leaves the view, so it keeps the sticky styles until then.
    if (this.supportsViewTimeline) {
      this.dom.classList.toggle(
        EditorStyleHelper.tableStickyHeader,
        tableRect.top < headerOffset && tableRect.bottom > headerOffset
      );
      return;
    }

    const headerRowHeight = headerRow.getBoundingClientRect().height;

    // Check if the table top is above the header area but the table extends below it
    const shouldStick =
      tableRect.top < headerOffset &&
      tableRect.bottom > headerOffset + headerRowHeight;

    if (shouldStick) {
      // Set the raw scroll offset - CSS will add the header offset
      const scrollOffset = Math.min(
        -tableRect.top,
        tableRect.height - headerRowHeight
      );
      this.dom.classList.add(EditorStyleHelper.tableStickyHeader);
      this.dom.style.setProperty("--sticky-scroll-offset", `${scrollOffset}px`);
    } else {
      this.dom.classList.remove(EditorStyleHelper.tableStickyHeader);
      this.dom.style.removeProperty("--sticky-scroll-offset");
    }
  }

  /**
   * Gets the current header offset from the CSS variable.
   *
   * @returns the offset in pixels from the top of the viewport.
   */
  private getHeaderOffset(): number {
    if (!isBrowser) {
      return HEADER_HEIGHT;
    }

    const value = getComputedStyle(document.documentElement).getPropertyValue(
      "--header-offset"
    );
    return value ? parseFloat(value) : HEADER_HEIGHT;
  }
}
