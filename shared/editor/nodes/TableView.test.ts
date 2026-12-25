import { describe, expect, it, vi } from "vitest";
import { table, td, th, tr } from "@shared/test/editor";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { TableView } from "./TableView";

describe.runIf(typeof document !== "undefined")(
  "TableView horizontal scrollbar handling",
  () => {
    const createTableViewWithScrollbar = (scrollbarHeight = 15) => {
      const node = table([
        tr([th("A"), th("B"), th("C")]),
        tr([td("1"), td("2"), td("3")]),
      ]);
      const view = new TableView(node, 25);
      document.body.appendChild(view.dom);

      const scrollable = view.dom.querySelector<HTMLDivElement>(
        `.${EditorStyleHelper.tableScrollable}`
      );
      if (!scrollable) {
        throw new Error("Expected scrollable wrapper");
      }

      Object.defineProperty(scrollable, "clientHeight", {
        configurable: true,
        value: 200,
      });
      Object.defineProperty(scrollable, "offsetHeight", {
        configurable: true,
        value: 200 + scrollbarHeight,
      });
      Object.defineProperty(scrollable, "clientWidth", {
        configurable: true,
        value: 400,
      });
      Object.defineProperty(scrollable, "scrollWidth", {
        configurable: true,
        value: 800,
      });
      scrollable.getBoundingClientRect = () =>
        ({
          top: 100,
          left: 50,
          width: 400,
          height: 200 + scrollbarHeight,
          right: 450,
          bottom: 300 + scrollbarHeight,
          x: 50,
          y: 100,
          toJSON: () => ({}),
        }) as DOMRect;

      // Trigger measurement update.
      view.update(node);

      return {
        view,
        scrollable,
        cleanup() {
          view.destroy();
          view.dom.remove();
        },
      };
    };

    it("sets --table-scrollbar-height from offsetHeight - clientHeight", () => {
      const { view, cleanup } = createTableViewWithScrollbar(16);
      try {
        expect(
          view.dom.style.getPropertyValue("--table-scrollbar-height")
        ).toBe("16px");
      } finally {
        cleanup();
      }
    });

    it("stops ProseMirror events and disables text selection while dragging the horizontal scrollbar", () => {
      const { view, scrollable, cleanup } = createTableViewWithScrollbar(15);
      const parentListener = vi.fn();
      view.dom.addEventListener("mousedown", parentListener);

      try {
        // Click inside the horizontal scrollbar strip (y = 100 + 200 + 5 = 305).
        const scrollbarMouseDown = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 305,
        });
        Object.defineProperty(scrollbarMouseDown, "target", {
          value: scrollable,
        });

        expect(view.stopEvent(scrollbarMouseDown)).toBe(true);

        scrollable.dispatchEvent(scrollbarMouseDown);

        // Must stop propagation to ProseMirror without preventing native scrollbar drag.
        expect(parentListener).not.toHaveBeenCalled();
        expect(scrollbarMouseDown.defaultPrevented).toBe(false);
        expect(scrollable.getAttribute("data-scrolling")).toBe("true");
        expect(
          document.body.classList.contains(
            EditorStyleHelper.tableScrollbarDragging
          )
        ).toBe(true);

        // Mousemove while dragging scrollbar is also stopped from ProseMirror.
        const dragMove = new MouseEvent("mousemove", { bubbles: true });
        expect(view.stopEvent(dragMove)).toBe(true);

        // Releasing mouse restores normal state.
        window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        expect(scrollable.hasAttribute("data-scrolling")).toBe(false);
        expect(
          document.body.classList.contains(
            EditorStyleHelper.tableScrollbarDragging
          )
        ).toBe(false);
      } finally {
        view.dom.removeEventListener("mousedown", parentListener);
        cleanup();
      }
    });

    it("does not intercept mousedown clicks above the scrollbar or inside table cells", () => {
      const { view, scrollable, cleanup } = createTableViewWithScrollbar(15);

      try {
        const aboveScrollbar = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 150,
        });
        Object.defineProperty(aboveScrollbar, "target", {
          value: scrollable,
        });
        expect(view.stopEvent(aboveScrollbar)).toBe(false);

        const cellEvent = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 305,
        });
        Object.defineProperty(cellEvent, "target", {
          value: view.table,
        });
        expect(view.stopEvent(cellEvent)).toBe(false);
      } finally {
        cleanup();
      }
    });
  }
);
