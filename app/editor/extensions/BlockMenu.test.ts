import { TextSelection } from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import { EditorStyleHelper } from "@shared/editor/styles/EditorStyleHelper";
import { RowSelection } from "@shared/editor/selection/RowSelection";
import {
  codeBlock,
  createEditorStateWithSelection,
  doc,
  heading,
  p,
  schema,
  table,
  td,
  tr,
} from "@shared/test/editor";
import {
  type BlockMenuContextMenuView,
  getBlockMenuContextMenuPos,
} from "./BlockMenu";

/**
 * Builds a minimal EditorView stand-in for testing contextmenu eligibility.
 */
function createMockView({
  state,
  editable = true,
  composing = false,
  dom,
  posAtCoords,
}: {
  state: ReturnType<typeof createEditorStateWithSelection>;
  editable?: boolean;
  composing?: boolean;
  dom: HTMLElement;
  posAtCoords?: (coords: {
    left: number;
    top: number;
  }) => { pos: number; inside: number } | null;
}): BlockMenuContextMenuView {
  return {
    state,
    editable,
    composing,
    dom,
    posAtCoords:
      posAtCoords ?? (() => ({ pos: state.selection.from, inside: 0 })),
  };
}

/**
 * Creates a MouseEvent with a specific DOM target (including Text nodes).
 */
function createContextMenuEvent(
  target: EventTarget | null,
  init: MouseEventInit = {}
): MouseEvent {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 120,
    clientY: 240,
    ...init,
  });

  if (target !== null) {
    Object.defineProperty(event, "target", {
      value: target,
      configurable: true,
    });
  }

  return event;
}

describe("getBlockMenuContextMenuPos", () => {
  afterEach(() => {
    document.body.className = "";
    document.body.innerHTML = "";
  });

  it("returns the clicked position for a paragraph or heading in edit mode", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    const textNode = document.createTextNode("Hello world");
    paragraphEl.appendChild(textNode);
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    const testDoc = doc([p("Hello world"), heading("Title")]);
    const state = createEditorStateWithSelection(testDoc, 1);

    // Element target on paragraph
    const view = createMockView({
      state,
      dom,
      posAtCoords: () => ({ pos: 6, inside: 0 }),
    });
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(paragraphEl))
    ).toBe(6);

    // Firefox Text node target inside paragraph
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(textNode))
    ).toBe(6);

    // Heading position
    const headingView = createMockView({
      state,
      dom,
      posAtCoords: () => ({ pos: 15, inside: 13 }),
    });
    expect(
      getBlockMenuContextMenuPos(
        headingView,
        createContextMenuEvent(paragraphEl)
      )
    ).toBe(15);
  });

  it("returns null in read-only mode", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    const state = createEditorStateWithSelection(doc([p("Hello")]), 2);
    const view = createMockView({ state, editable: false, dom });

    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(paragraphEl))
    ).toBeNull();
  });

  it("returns null when modifier keys are held so native menu stays accessible", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    const state = createEditorStateWithSelection(doc([p("Hello")]), 2);
    const view = createMockView({ state, dom });

    expect(
      getBlockMenuContextMenuPos(
        view,
        createContextMenuEvent(paragraphEl, { shiftKey: true })
      )
    ).toBeNull();
    expect(
      getBlockMenuContextMenuPos(
        view,
        createContextMenuEvent(paragraphEl, { ctrlKey: true })
      )
    ).toBeNull();
    expect(
      getBlockMenuContextMenuPos(
        view,
        createContextMenuEvent(paragraphEl, { metaKey: true })
      )
    ).toBeNull();
    expect(
      getBlockMenuContextMenuPos(
        view,
        createContextMenuEvent(paragraphEl, { altKey: true })
      )
    ).toBeNull();
  });

  it("returns null when table rows or cells are selected or were just dismissed on pointerdown", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    const testDoc = doc([
      table([tr([td("a1"), td("a2")]), tr([td("b1"), td("b2")])]),
      p("after"),
    ]);
    const base = createEditorStateWithSelection(testDoc, 4);

    // Active RowSelection
    const rowSelected = base.apply(
      base.tr.setSelection(RowSelection.fromIndex(testDoc.resolve(2), 0))
    );
    const rowView = createMockView({
      state: rowSelected,
      dom,
      posAtCoords: () => ({ pos: 4, inside: 3 }),
    });
    expect(
      getBlockMenuContextMenuPos(rowView, createContextMenuEvent(paragraphEl))
    ).toBeNull();

    // Active CellSelection
    const cellSelected = base.apply(
      base.tr.setSelection(CellSelection.create(testDoc, 2, 8))
    );
    const cellView = createMockView({
      state: cellSelected,
      dom,
      posAtCoords: () => ({ pos: 4, inside: 3 }),
    });
    expect(
      getBlockMenuContextMenuPos(cellView, createContextMenuEvent(paragraphEl))
    ).toBeNull();

    // Row/cell selection was collapsed on pointerdown before contextmenu fired
    const collapsedView = createMockView({
      state: base,
      dom,
      posAtCoords: () => ({ pos: 4, inside: 3 }),
    });
    expect(
      getBlockMenuContextMenuPos(
        collapsedView,
        createContextMenuEvent(paragraphEl),
        { blockedOnPointerDown: true }
      )
    ).toBeNull();
  });

  it("returns null when text is selected", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    const testDoc = doc([p("Hello world")]);
    const base = createEditorStateWithSelection(testDoc, 1);
    const selected = base.apply(
      base.tr.setSelection(TextSelection.create(testDoc, 1, 6))
    );
    const view = createMockView({
      state: selected,
      dom,
      posAtCoords: () => ({ pos: 3, inside: 0 }),
    });

    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(paragraphEl))
    ).toBeNull();
  });

  it("returns null inside code blocks, inline code, and links", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    document.body.appendChild(dom);

    // Code block
    const codeDoc = doc([codeBlock("const x = 1;")]);
    const codeState = createEditorStateWithSelection(codeDoc, 2);
    const codeView = createMockView({
      state: codeState,
      dom,
      posAtCoords: () => ({ pos: 4, inside: 0 }),
    });
    expect(
      getBlockMenuContextMenuPos(codeView, createContextMenuEvent(paragraphEl))
    ).toBeNull();

    // Inline code
    const inlineCodeDoc = doc([
      schema.nodes.paragraph.create(null, [
        schema.text("snippet", [schema.marks.code_inline.create()]),
      ]),
    ]);
    const inlineCodeState = createEditorStateWithSelection(inlineCodeDoc, 1);
    const inlineCodeView = createMockView({
      state: inlineCodeState,
      dom,
      posAtCoords: () => ({ pos: 3, inside: 0 }),
    });
    expect(
      getBlockMenuContextMenuPos(
        inlineCodeView,
        createContextMenuEvent(paragraphEl)
      )
    ).toBeNull();

    // Link mark
    const linkDoc = doc([
      schema.nodes.paragraph.create(null, [
        schema.text("Outline", [
          schema.marks.link.create({ href: "https://example.com" }),
        ]),
      ]),
    ]);
    const linkState = createEditorStateWithSelection(linkDoc, 1);
    const linkView = createMockView({
      state: linkState,
      dom,
      posAtCoords: () => ({ pos: 3, inside: 0 }),
    });
    expect(
      getBlockMenuContextMenuPos(linkView, createContextMenuEvent(paragraphEl))
    ).toBeNull();
  });

  it("returns null for interactive widgets, media, links, and table grips", () => {
    const dom = document.createElement("div");
    const rowGrip = document.createElement("a");
    rowGrip.className = EditorStyleHelper.tableGripRow;
    const img = document.createElement("img");
    const nonEditable = document.createElement("div");
    nonEditable.setAttribute("contenteditable", "false");
    const captionChild = document.createElement("p");
    nonEditable.appendChild(captionChild);

    dom.append(rowGrip, img, nonEditable);
    document.body.appendChild(dom);

    const state = createEditorStateWithSelection(doc([p("Hello")]), 2);
    const view = createMockView({ state, dom });

    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(rowGrip))
    ).toBeNull();
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(img))
    ).toBeNull();
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(captionChild))
    ).toBeNull();
  });

  it("returns null for touch long-press, active drags, detached targets, and outside targets", () => {
    const dom = document.createElement("div");
    const paragraphEl = document.createElement("p");
    dom.appendChild(paragraphEl);
    const outsideEl = document.createElement("div");
    document.body.append(dom, outsideEl);

    const state = createEditorStateWithSelection(doc([p("Hello")]), 2);
    const view = createMockView({ state, dom });

    // Touch long-press
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(paragraphEl), {
        pointerType: "touch",
      })
    ).toBeNull();

    // Outside editor
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(outsideEl))
    ).toBeNull();

    // Detached text node
    const detachedText = document.createTextNode("orphan");
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(detachedText))
    ).toBeNull();

    // While dragging table rows/columns
    document.body.classList.add(EditorStyleHelper.tableDragging);
    expect(
      getBlockMenuContextMenuPos(view, createContextMenuEvent(paragraphEl))
    ).toBeNull();
  });
});
