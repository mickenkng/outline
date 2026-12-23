import type { Node } from "prosemirror-model";
import {
  EditorState,
  TextSelection,
  type Command,
  type Transaction,
} from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";
import {
  createEditorStateWithSelection,
  doc,
  p,
  table,
  tr,
  td,
  th,
} from "@shared/test/editor";
import {
  TableFilterPlugin,
  openTableFilterMenu,
  setLocalTableFilters,
  tableFilterPluginKey,
} from "../plugins/TableFilterPlugin";
import { canMergeCells, getRowIndex } from "../queries/table";
import { TableFilterOperator, TableSortDirection } from "../types";
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteRows,
  mergeCellsAndCollapse,
  selectColumn,
  selectRow,
  setCellAlignment,
  sortTable,
  sortTableAtPosition,
  toggleCellSelectionBackground,
} from "./table";

/**
 * Applies a command to the state and returns the resulting state.
 */
function run(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tx) => {
    next = next.apply(tx);
  });
  return next;
}

/**
 * Returns the text and rowspan of each cell in the first table of the state.
 */
function getCells(state: EditorState): string[][] {
  const rows: string[][] = [];
  (state.doc.firstChild as Node).forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      cells.push(
        cell.attrs.rowspan > 1
          ? `${cell.textContent}:${cell.attrs.rowspan}`
          : cell.textContent
      );
    });
    rows.push(cells);
  });
  return rows;
}

/**
 * Creates a state with a table whose first column has a cell spanning rows
 * one to three.
 */
function createMergedState(): EditorState {
  const testDoc = doc([
    table([
      tr([td("h0"), td("h1")]),
      tr([td("M", { rowspan: 3 }), td("b1")]),
      tr([td("b2")]),
      tr([td("b3")]),
    ]),
  ]);
  return createEditorStateWithSelection(testDoc, 4);
}

/**
 * Builds a table document from a 2D array of cell strings (rows of columns),
 * runs sortTable on the given column, and returns the resulting rows as a 2D
 * array of cell text.
 */
function runSort(
  data: string[][],
  index: number,
  direction: "asc" | "desc"
): string[][] {
  const testDoc = doc([
    table(data.map((row) => tr(row.map((cell) => td(cell))))),
  ]);
  // place the selection inside the first cell of the table
  let state = createEditorStateWithSelection(testDoc, 4);

  sortTable({ index, direction })(state, (tx) => {
    state = state.apply(tx);
  });

  const resultTable = state.doc.firstChild as Node;
  const rows: string[][] = [];
  resultTable.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(cell.textContent));
    rows.push(cells);
  });
  return rows;
}

describe("sortTable", () => {
  it("sorts a text column ascending and descending", () => {
    const data = [["banana"], ["apple"], ["cherry"]];
    expect(runSort(data, 0, "asc")).toEqual([
      ["apple"],
      ["banana"],
      ["cherry"],
    ]);
    expect(runSort(data, 0, "desc")).toEqual([
      ["cherry"],
      ["banana"],
      ["apple"],
    ]);
  });

  it("sorts IP addresses octet-wise within a subnet", () => {
    const data = [["192.168.69.10"], ["192.168.69.9"], ["192.168.69.2"]];
    expect(runSort(data, 0, "asc")).toEqual([
      ["192.168.69.2"],
      ["192.168.69.9"],
      ["192.168.69.10"],
    ]);
  });

  it("sorts IP addresses octet-wise across subnets", () => {
    const data = [["192.168.150.10"], ["192.168.69.20"], ["10.0.0.1"]];
    expect(runSort(data, 0, "asc")).toEqual([
      ["10.0.0.1"],
      ["192.168.69.20"],
      ["192.168.150.10"],
    ]);
  });

  it("keeps empty cells last in both directions", () => {
    const data = [["b"], [""], ["a"], ["c"]];
    expect(runSort(data, 0, "asc")).toEqual([["a"], ["b"], ["c"], [""]]);
    expect(runSort(data, 0, "desc")).toEqual([["c"], ["b"], ["a"], [""]]);
  });

  it("is stable so sorts can be chained into a multi-key order", () => {
    // Inventory of [VLAN, IP]. First sort by the secondary key (IP), then by
    // the primary key (VLAN). A stable sort must preserve the IP order within
    // each VLAN group.
    const inventory = [
      ["20", "192.168.20.10"],
      ["10", "192.168.10.5"],
      ["20", "192.168.20.2"],
      ["10", "192.168.10.20"],
      ["10", "192.168.10.3"],
    ];

    const byIP = runSort(inventory, 1, "asc");
    const byVlanThenIP = runSort(byIP, 0, "asc");

    expect(byVlanThenIP).toEqual([
      ["10", "192.168.10.3"],
      ["10", "192.168.10.5"],
      ["10", "192.168.10.20"],
      ["20", "192.168.20.2"],
      ["20", "192.168.20.10"],
    ]);
  });
});

describe("sortTableAtPosition", () => {
  it("sorts ascending and descending when selection is outside the table", () => {
    const testDoc = doc([
      p("Intro"),
      table([
        tr([th("Host"), th("IP")]),
        tr([td("c"), td("192.168.1.10")]),
        tr([td("a"), td("192.168.1.2")]),
        tr([td("b"), td("192.168.1.9")]),
      ]),
    ]);
    const tablePos = testDoc.child(0).nodeSize;
    let state = createEditorStateWithSelection(testDoc, 1);

    state = run(
      state,
      sortTableAtPosition({
        pos: tablePos,
        index: 1,
        direction: TableSortDirection.Asc,
      })
    );

    const readRows = (s: EditorState) => {
      const result: string[][] = [];
      s.doc.nodeAt(tablePos)?.forEach((row) => {
        const cells: string[] = [];
        row.forEach((cell) => cells.push(cell.textContent));
        result.push(cells);
      });
      return result;
    };

    expect(readRows(state)).toEqual([
      ["Host", "IP"],
      ["a", "192.168.1.2"],
      ["b", "192.168.1.9"],
      ["c", "192.168.1.10"],
    ]);

    state = run(
      state,
      sortTableAtPosition({
        pos: tablePos,
        index: 0,
        direction: TableSortDirection.Desc,
      })
    );

    expect(readRows(state)).toEqual([
      ["Host", "IP"],
      ["c", "192.168.1.10"],
      ["b", "192.168.1.9"],
      ["a", "192.168.1.2"],
    ]);
  });

  it("sorts rows by cell background color including legacy preset hex values", () => {
    const testDoc = doc([
      table([
        tr([th("Name"), th("Status")]),
        tr([td("First"), td("Plain")]),
        tr([
          td("Second"),
          td("Yellow", {
            marks: [{ type: "background", attrs: { color: "yellow" } }],
          }),
        ]),
        tr([
          td("Third"),
          td("Legacy yellow", {
            marks: [{ type: "background", attrs: { color: "#fdea9bb3" } }],
          }),
        ]),
      ]),
    ]);

    const state = run(
      createEditorStateWithSelection(testDoc, 4),
      sortTableAtPosition({
        pos: 0,
        index: 1,
        direction: TableSortDirection.Color,
        color: "yellow",
      })
    );

    expect(getCells(state)).toEqual([
      ["Name", "Status"],
      ["Second", "Yellow"],
      ["Third", "Legacy yellow"],
      ["First", "Plain"],
    ]);
  });

  it("moves rowspan-linked row groups together intact when sorting", () => {
    const testDoc = doc([
      table([
        tr([th("Group"), th("Item")]),
        tr([td("Zebra", { rowspan: 2 }), td("z1")]),
        tr([td("z2")]),
        tr([td("Alpha"), td("a1")]),
      ]),
    ]);

    const state = run(
      createEditorStateWithSelection(testDoc, 4),
      sortTableAtPosition({
        pos: 0,
        index: 0,
        direction: TableSortDirection.Asc,
      })
    );

    expect(getCells(state)).toEqual([
      ["Group", "Item"],
      ["Alpha", "a1"],
      ["Zebra:2", "z1"],
      ["z2"],
    ]);
  });

  it("keeps open filter menu and local filters intact after sorting", () => {
    const testDoc = doc([
      table([
        tr([th("Name")]),
        tr([td("Charlie")]),
        tr([td("Alpha")]),
        tr([td("Bravo")]),
      ]),
    ]);

    let state = EditorState.create({
      doc: testDoc,
      plugins: [new TableFilterPlugin()],
    });
    state = state.apply(openTableFilterMenu(state.tr, { pos: 0, column: 0 }));
    state = state.apply(
      setLocalTableFilters(state.tr, 0, [
        {
          column: 0,
          operator: TableFilterOperator.Contains,
          values: ["a"],
        },
      ])
    );

    state = run(
      state,
      sortTableAtPosition({
        pos: 0,
        index: 0,
        direction: TableSortDirection.Asc,
      })
    );

    expect(getCells(state)).toEqual([
      ["Name"],
      ["Alpha"],
      ["Bravo"],
      ["Charlie"],
    ]);
    const pluginState = tableFilterPluginKey.getState(state);
    expect(pluginState?.open).toEqual({ pos: 0, column: 0 });
    expect(pluginState?.local.get(0)).toEqual([
      {
        column: 0,
        operator: TableFilterOperator.Contains,
        values: ["a"],
      },
    ]);
  });

  it("does not dispatch when rows are already in sorted order", () => {
    const testDoc = doc([
      table([tr([th("Name")]), tr([td("Alpha")]), tr([td("Bravo")])]),
    ]);
    const state = createEditorStateWithSelection(testDoc, 4);
    let dispatched = false;

    const ok = sortTableAtPosition({
      pos: 0,
      index: 0,
      direction: TableSortDirection.Asc,
    })(state, () => {
      dispatched = true;
    });

    expect(ok).toBe(true);
    expect(dispatched).toBe(false);
  });
});

describe("merged cells", () => {
  it("selects the row under a merged cell by its index", () => {
    const state = run(createMergedState(), selectRow(2));
    expect(getRowIndex(state)).toBe(2);
  });

  it("deletes only the selected row inside a merged cell", () => {
    let state = run(createMergedState(), selectRow(2));
    state = run(state, deleteRows());
    expect(getCells(state)).toEqual([["h0", "h1"], ["M:2", "b1"], ["b3"]]);
  });

  it("keeps a merged cell when deleting its first row", () => {
    let state = run(createMergedState(), selectRow(1));
    state = run(state, deleteRows());
    expect(getCells(state)).toEqual([["h0", "h1"], ["M:2", "b2"], ["b3"]]);
  });

  it("inserts a row after the selected row inside a merged cell", () => {
    let state = run(createMergedState(), selectRow(2));
    state = run(state, addRowAfter({ index: getRowIndex(state) }));
    expect(getCells(state)).toEqual([
      ["h0", "h1"],
      ["M:4", "b1"],
      ["b2"],
      [""],
      ["b3"],
    ]);
  });

  it("only merges a row when no cell spans beyond it", () => {
    const testDoc = doc([
      table([
        tr([td("M", { rowspan: 2 }), td("a1"), td("a2")]),
        tr([td("b1"), td("b2")]),
        tr([td("c0"), td("c1"), td("c2")]),
      ]),
    ]);
    const state = createEditorStateWithSelection(testDoc, 4);
    expect(canMergeCells(run(state, selectRow(0)))).toBe(false);
    expect(canMergeCells(run(state, selectRow(1)))).toBe(false);
    expect(
      canMergeCells(run(run(state, selectRow(1)), selectRow(2, true)))
    ).toBe(false);

    const merged = run(run(state, selectRow(2)), mergeCellsAndCollapse());
    expect(getCells(merged)).toEqual([
      ["M:2", "a1", "a2"],
      ["b1", "b2"],
      ["c0c1c2"],
    ]);
  });

  it("only merges a column when no cell spans beyond it", () => {
    const testDoc = doc([
      table([
        tr([td("M", { colspan: 2 }), td("a2")]),
        tr([td("b0"), td("b1"), td("b2")]),
      ]),
    ]);
    const state = createEditorStateWithSelection(testDoc, 4);
    expect(canMergeCells(run(state, selectColumn(1)))).toBe(false);
    expect(canMergeCells(run(state, selectColumn(2)))).toBe(true);
  });

  it("keeps repeated content once when merging cells", () => {
    const testDoc = doc([
      table([
        tr([td("A"), td("1")]),
        tr([td("A"), td("2")]),
        tr([td("B"), td("3")]),
      ]),
    ]);
    let state = createEditorStateWithSelection(testDoc, 4);
    state = run(state, selectColumn(0));
    state = run(state, mergeCellsAndCollapse());

    const merged = (state.doc.firstChild as Node).child(0).child(0);
    expect(merged.attrs.rowspan).toBe(3);
    expect(merged.childCount).toBe(2);
    expect(merged.textContent).toBe("AB");
  });
});

/**
 * Creates a minimal stand-in for an EditorView whose dispatch also applies a
 * further document change, as a plugin view reacting to an update would.
 */
function createDivergingView(initial: EditorState) {
  const view = {
    state: initial,
    dispatch(tx: Transaction) {
      view.state = view.state.apply(tx);
      view.state = view.state.apply(view.state.tr.insertText("!", 1));
    },
  };
  return view;
}

describe("table insert commands with a view", () => {
  const commands: [string, Command][] = [
    ["addRowBefore", addRowBefore({ index: 0 })],
    ["addRowAfter", addRowAfter({ index: 0 })],
    ["addColumnBefore", addColumnBefore({ index: 0 })],
    ["addColumnAfter", addColumnAfter({ index: 0 })],
  ];

  it.each(commands)(
    "%s reads the view state between chained steps",
    (_name, command) => {
      const testDoc = doc([
        table([tr([td("a"), td("b")]), tr([td("c"), td("d")])]),
      ]);
      const view = createDivergingView(
        createEditorStateWithSelection(testDoc, 4)
      );
      const editorView: Pick<EditorView, "state" | "dispatch"> = view;

      expect(() =>
        command(view.state, view.dispatch, editorView as EditorView)
      ).not.toThrow();
    }
  );
});

/**
 * Returns the alignment attribute of each cell in the first table of the state.
 */
function getCellAlignments(state: EditorState): (string | null)[][] {
  const rows: (string | null)[][] = [];
  (state.doc.firstChild as Node).forEach((row) => {
    const cells: (string | null)[] = [];
    row.forEach((cell) => {
      cells.push(cell.attrs.alignment);
    });
    rows.push(cells);
  });
  return rows;
}

/**
 * Collects the document positions of all td/th cells in the first table.
 */
function getTableCellPositions(state: EditorState): number[] {
  const positions: number[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === "td" || node.type.name === "th") {
      positions.push(pos);
    }
  });
  return positions;
}

describe("setCellAlignment", () => {
  it("aligns only the selected cells in a multi-cell CellSelection and preserves the selection", () => {
    const testDoc = doc([
      table([
        tr([th("h0"), th("h1"), th("h2")]),
        tr([td("a0"), td("a1"), td("a2")]),
        tr([td("b0"), td("b1"), td("b2")]),
      ]),
    ]);
    const base = createEditorStateWithSelection(testDoc, 4);
    const positions = getTableCellPositions(base);

    // Select a 2x2 block covering (0,1), (0,2), (1,1), (1,2)
    const selected = base.apply(
      base.tr.setSelection(
        CellSelection.create(testDoc, positions[1], positions[5])
      )
    );

    const aligned = run(selected, setCellAlignment({ alignment: "center" }));

    expect(getCellAlignments(aligned)).toEqual([
      [null, "center", "center"],
      [null, "center", "center"],
      [null, null, null],
    ]);
    expect(aligned.selection instanceof CellSelection).toBe(true);
    expect((aligned.selection as CellSelection).$anchorCell.pos).toBe(
      positions[1]
    );
    expect((aligned.selection as CellSelection).$headCell.pos).toBe(
      positions[5]
    );
  });

  it("aligns a single cell when text inside that cell is selected and preserves TextSelection", () => {
    const testDoc = doc([
      table([tr([td("alpha"), td("beta")]), tr([td("gamma"), td("delta")])]),
    ]);
    const base = createEditorStateWithSelection(testDoc, 4);
    const positions = getTableCellPositions(base);
    const cellTextStart = positions[1] + 2;

    const textSelected = base.apply(
      base.tr.setSelection(
        TextSelection.create(testDoc, cellTextStart, cellTextStart + 4)
      )
    );

    const aligned = run(textSelected, setCellAlignment({ alignment: "right" }));

    expect(getCellAlignments(aligned)).toEqual([
      [null, "right"],
      [null, null],
    ]);
    expect(aligned.selection instanceof TextSelection).toBe(true);
    expect(aligned.selection.from).toBe(cellTextStart);
    expect(aligned.selection.to).toBe(cellTextStart + 4);
  });

  it("preserves existing cell attributes such as colspan, rowspan, colwidth, and marks", () => {
    const testDoc = doc([
      table([
        tr([td("merged", { colspan: 2, colwidth: [120, 140] }), td("side")]),
        tr([td("c0"), td("c1"), td("c2")]),
      ]),
    ]);
    const base = createEditorStateWithSelection(testDoc, 4);
    const positions = getTableCellPositions(base);
    let selected = base.apply(
      base.tr.setSelection(
        CellSelection.create(testDoc, positions[0], positions[0])
      )
    );
    selected = run(
      selected,
      toggleCellSelectionBackground({ color: "#ffeeaa" })
    );

    const aligned = run(selected, setCellAlignment({ alignment: "right" }));
    const mergedCell = aligned.doc.nodeAt(positions[0]);

    expect(mergedCell?.attrs).toMatchObject({
      alignment: "right",
      colspan: 2,
      rowspan: 1,
      colwidth: [120, 140],
      marks: [{ type: "background", attrs: { color: "#ffeeaa" } }],
    });
  });

  it("returns false outside a table or when selection spans outside a cell", () => {
    const testDoc = doc([table([tr([td("inside")])]), p("outside")]);
    const outsideState = createEditorStateWithSelection(
      testDoc,
      testDoc.content.size - 2
    );

    const dispatch = vi.fn();
    expect(
      setCellAlignment({ alignment: "center" })(outsideState, dispatch)
    ).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();

    const spanningState = outsideState.apply(
      outsideState.tr.setSelection(
        TextSelection.create(testDoc, 4, testDoc.content.size - 2)
      )
    );
    expect(
      setCellAlignment({ alignment: "center" })(spanningState, dispatch)
    ).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does not dispatch a transaction when selected cells already have the target alignment", () => {
    const testDoc = doc([
      table([
        tr([
          td("a", { alignment: "center" }),
          td("b", { alignment: "center" }),
        ]),
      ]),
    ]);
    const base = createEditorStateWithSelection(testDoc, 4);
    const positions = getTableCellPositions(base);
    const selected = base.apply(
      base.tr.setSelection(
        CellSelection.create(testDoc, positions[0], positions[1])
      )
    );

    const dispatch = vi.fn();
    expect(setCellAlignment({ alignment: "center" })(selected, dispatch)).toBe(
      true
    );
    expect(dispatch).not.toHaveBeenCalled();
  });
});
