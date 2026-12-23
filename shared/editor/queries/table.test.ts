import { TextSelection } from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import {
  createEditorStateWithSelection,
  doc,
  p,
  table,
  td,
  th,
  tr,
} from "@shared/test/editor";
import {
  getAlignmentSetForSelectedCells,
  getSelectedCellPositions,
  hasCellSelectionBackground,
  hasTableSelectionChanged,
} from "./table";
import type { NodeAttrMark } from "../types";

/**
 * Document layout:
 *
 *   0  table
 *   1    tr
 *   2      td   (content starts at 3, paragraph text at 4)
 *   9      td   (content starts at 10, paragraph text at 11)
 *  18  paragraph "between"  (text at 19)
 *  27  table
 *  28   tr
 *  29     td   (paragraph text at 31)
 */
function state(pos: number) {
  return createEditorStateWithSelection(
    doc([
      table([tr([td("one"), td("two")])]),
      p("between"),
      table([tr([td("three")])]),
    ]),
    pos
  );
}

describe("hasTableSelectionChanged", () => {
  it("is false when the selection is not set", () => {
    const s = state(4);
    const t = s.tr.insertText("x", 5);
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(false);
  });

  it("is false when the cursor moves within one table", () => {
    const s = state(4);
    const t = s.tr.setSelection(TextSelection.create(s.doc, 12));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(false);
  });

  it("is false when typing keeps the cursor in the same table", () => {
    const s = state(4);
    const t = s.tr.insertText("x", 4);
    t.setSelection(TextSelection.create(t.doc, 5));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(false);
  });

  it("is false when the cursor moves outside of any table", () => {
    const s = state(19);
    const t = s.tr.setSelection(TextSelection.create(s.doc, 22));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(false);
  });

  it("is true when the cursor moves out of a table", () => {
    const s = state(4);
    const t = s.tr.setSelection(TextSelection.create(s.doc, 19));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(true);
  });

  it("is true when the cursor moves into a table", () => {
    const s = state(19);
    const t = s.tr.setSelection(TextSelection.create(s.doc, 4));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(true);
  });

  it("is true when the cursor moves between tables", () => {
    const s = state(4);
    const t = s.tr.setSelection(TextSelection.create(s.doc, 31));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(true);
  });

  it("is true when cells become selected", () => {
    const s = state(4);
    const t = s.tr.setSelection(CellSelection.create(s.doc, 2, 9));
    expect(hasTableSelectionChanged(t, s, s.apply(t))).toBe(true);
  });

  it("is true when a cell selection is dropped", () => {
    const s = state(4);
    const selected = s.apply(
      s.tr.setSelection(CellSelection.create(s.doc, 2, 9))
    );
    const t = selected.tr.setSelection(TextSelection.create(selected.doc, 4));
    expect(hasTableSelectionChanged(t, selected, selected.apply(t))).toBe(true);
  });
});

describe("getSelectedCellPositions", () => {
  it("returns all cell positions in a multi-cell CellSelection", () => {
    const s = state(4);
    const selected = s.apply(
      s.tr.setSelection(CellSelection.create(s.doc, 2, 9))
    );
    expect(getSelectedCellPositions(selected)).toEqual([2, 9]);
  });

  it("returns the enclosing cell position for a TextSelection inside one cell", () => {
    const s = state(4);
    const rangeSelected = s.apply(
      s.tr.setSelection(TextSelection.create(s.doc, 4, 7))
    );
    expect(getSelectedCellPositions(s)).toEqual([2]);
    expect(getSelectedCellPositions(rangeSelected)).toEqual([2]);
  });

  it("returns an empty array outside a table or spanning outside a cell", () => {
    const outside = state(19);
    expect(getSelectedCellPositions(outside)).toEqual([]);

    const spanning = outside.apply(
      outside.tr.setSelection(TextSelection.create(outside.doc, 4, 21))
    );
    expect(getSelectedCellPositions(spanning)).toEqual([]);
  });
});

describe("getAlignmentSetForSelectedCells", () => {
  it("treats unset cell alignment as left and reports uniform vs mixed alignments", () => {
    const testDoc = doc([
      table([
        tr([
          th("H1", { alignment: "center" }),
          th("H2", { alignment: "center" }),
        ]),
        tr([td("A"), td("B", { alignment: "right" })]),
      ]),
      p("outside"),
    ]);

    const cellPositions: number[] = [];
    testDoc.descendants((node, pos) => {
      if (node.type.name === "td" || node.type.name === "th") {
        cellPositions.push(pos);
      }
    });

    const base = createEditorStateWithSelection(testDoc, 4);

    // Header row: both centered
    const headersSelected = base.apply(
      base.tr.setSelection(
        CellSelection.create(testDoc, cellPositions[0], cellPositions[1])
      )
    );
    expect(
      Array.from(getAlignmentSetForSelectedCells(headersSelected))
    ).toEqual(["center"]);

    // Body row: null (left) and right -> mixed
    const bodySelected = base.apply(
      base.tr.setSelection(
        CellSelection.create(testDoc, cellPositions[2], cellPositions[3])
      )
    );
    expect(getAlignmentSetForSelectedCells(bodySelected)).toEqual(
      new Set(["left", "right"])
    );

    // Single cell with default null alignment -> treated as left
    const singleLeft = createEditorStateWithSelection(
      testDoc,
      cellPositions[2] + 2
    );
    expect(Array.from(getAlignmentSetForSelectedCells(singleLeft))).toEqual([
      "left",
    ]);

    // Outside table -> empty set
    const outside = createEditorStateWithSelection(
      testDoc,
      testDoc.content.size - 2
    );
    expect(getAlignmentSetForSelectedCells(outside).size).toBe(0);
  });
});

describe("hasCellSelectionBackground", () => {
  const background = (color: string): { marks: NodeAttrMark[] } => ({
    marks: [{ type: "background", attrs: { color } }],
  });
  // The cells start at positions 2, 9 and 16.
  const cells = doc([
    table([
      tr([
        td("one", background("#fdea9bb3")),
        td("two", background("yellow")),
        td("three"),
      ]),
    ]),
  ]);

  it("matches a preset in every cell, also when stored as hex", () => {
    const selection = CellSelection.create(cells, 2, 9);
    expect(hasCellSelectionBackground(selection, "yellow")).toBe(true);
    expect(hasCellSelectionBackground(selection, "red")).toBe(false);
  });

  it("is false when a selected cell has no background", () => {
    const selection = CellSelection.create(cells, 2, 16);
    expect(hasCellSelectionBackground(selection, "yellow")).toBe(false);
  });
});
