import { Schema, type Node } from "prosemirror-model";
import {
  getHiddenTableRows,
  getSortedTableRows,
  getTableColumnColors,
  getTableRowGroups,
  isTableFilterable,
  NO_CELL_COLOR,
} from "./tableFilter";
import { TableFilterOperator, TableSortDirection } from "../types";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    text: { group: "inline" },
    table: {
      group: "block",
      content: "tr+",
      tableRole: "table",
      attrs: { filters: { default: null } },
    },
    tr: {
      content: "(td | th)+",
      tableRole: "row",
    },
    th: {
      content: "block+",
      tableRole: "header_cell",
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        marks: { default: undefined },
      },
    },
    td: {
      content: "block+",
      tableRole: "cell",
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        marks: { default: undefined },
      },
    },
  },
});

function buildCell(
  type: "th" | "td",
  text: string,
  backgroundColor?: string
): Node {
  const paragraph = text
    ? schema.nodes.paragraph.create(null, schema.text(text))
    : schema.nodes.paragraph.create();
  const marks = backgroundColor
    ? [{ type: "background", attrs: { color: backgroundColor } }]
    : undefined;
  return schema.nodes[type].create({ marks }, [paragraph]);
}

function buildTable(
  headers: string[],
  rows: { text: string; color?: string }[][]
): Node {
  const headerRow = schema.nodes.tr.create(
    null,
    headers.map((h) => buildCell("th", h))
  );
  const bodyRows = rows.map((row) =>
    schema.nodes.tr.create(
      null,
      row.map((cell) => buildCell("td", cell.text, cell.color))
    )
  );
  return schema.nodes.table.create(null, [headerRow, ...bodyRows]);
}

describe("tableFilter sorting and cell color support", () => {
  const table = buildTable(
    ["Name", "Priority", "Score"],
    [
      [{ text: "Charlie" }, { text: "Low", color: "#00ff00" }, { text: "10" }],
      [{ text: "" }, { text: "High", color: "#ff0000" }, { text: "2" }],
      [{ text: "Alpha" }, { text: "None" }, { text: "100" }],
      [{ text: "bravo" }, { text: "High", color: "#ff0000" }, { text: "" }],
    ]
  );

  it("sorts ascending with natural numeric ordering and empty cells last", () => {
    expect(
      getSortedTableRows(table, {
        column: 0,
        direction: TableSortDirection.Asc,
      })
    ).toEqual([3, 4, 1, 2]);

    expect(
      getSortedTableRows(table, {
        column: 2,
        direction: TableSortDirection.Asc,
      })
    ).toEqual([2, 1, 3, 4]);
  });

  it("sorts descending with natural numeric ordering and empty cells last", () => {
    expect(
      getSortedTableRows(table, {
        column: 0,
        direction: TableSortDirection.Desc,
      })
    ).toEqual([1, 4, 3, 2]);

    expect(
      getSortedTableRows(table, {
        column: 2,
        direction: TableSortDirection.Desc,
      })
    ).toEqual([3, 1, 2, 4]);
  });

  it("sorts by cell background color placing matching rows on top", () => {
    expect(
      getSortedTableRows(table, {
        column: 1,
        direction: TableSortDirection.Color,
        color: "#ff0000",
      })
    ).toEqual([2, 4, 1, 3]);

    expect(
      getSortedTableRows(table, {
        column: 1,
        direction: TableSortDirection.Color,
        color: NO_CELL_COLOR,
      })
    ).toEqual([3, 1, 2, 4]);
  });

  it("extracts distinct cell background colors for a column", () => {
    expect(getTableColumnColors(table, 1)).toEqual([
      "#00ff00",
      "#ff0000",
      NO_CELL_COLOR,
    ]);
    // Column without any colored cells returns empty array.
    expect(getTableColumnColors(table, 0)).toEqual([]);
  });

  it("filters rows by cell background color (ColorIs and ColorIsNot)", () => {
    expect(
      getHiddenTableRows(table, [
        {
          column: 1,
          operator: TableFilterOperator.ColorIs,
          values: ["#ff0000"],
        },
      ])
    ).toEqual([1, 3]);

    expect(
      getHiddenTableRows(table, [
        {
          column: 1,
          operator: TableFilterOperator.ColorIsNot,
          values: ["#ff0000"],
        },
      ])
    ).toEqual([2, 4]);

    expect(
      getHiddenTableRows(table, [
        {
          column: 1,
          operator: TableFilterOperator.ColorIs,
          values: [NO_CELL_COLOR],
        },
      ])
    ).toEqual([1, 2, 4]);
  });
});

describe("tableFilter merged cell support", () => {
  const cell = (
    type: "th" | "td",
    text: string,
    attrs: { colspan?: number; rowspan?: number } = {}
  ) =>
    schema.nodes[type].create(attrs, [
      text
        ? schema.nodes.paragraph.create(null, schema.text(text))
        : schema.nodes.paragraph.create(),
    ]);

  it("allows filtering and sorting on tables with merged header or body cells", () => {
    const mergedHeader = schema.nodes.table.create(null, [
      schema.nodes.tr.create(null, [
        cell("th", "Group", { colspan: 2 }),
        cell("th", "Score"),
      ]),
      schema.nodes.tr.create(null, [
        cell("td", "A"),
        cell("td", "1"),
        cell("td", "10"),
      ]),
    ]);
    expect(isTableFilterable(mergedHeader)).toBe(true);

    const mergedBody = schema.nodes.table.create(null, [
      schema.nodes.tr.create(null, [cell("th", "Group"), cell("th", "Item")]),
      schema.nodes.tr.create(null, [
        cell("td", "Zebra", { rowspan: 2 }),
        cell("td", "z1"),
      ]),
      schema.nodes.tr.create(null, [cell("td", "z2")]),
      schema.nodes.tr.create(null, [cell("td", "Alpha"), cell("td", "a1")]),
    ]);
    expect(isTableFilterable(mergedBody)).toBe(true);
    expect(getTableRowGroups(mergedBody)).toEqual({
      headerRows: 1,
      bodyGroups: [
        { start: 1, end: 2 },
        { start: 3, end: 3 },
      ],
    });
  });

  it("returns false when row 0 spans the entire table or lacks header cells", () => {
    const noHeader = schema.nodes.table.create(null, [
      schema.nodes.tr.create(null, [cell("td", "A")]),
      schema.nodes.tr.create(null, [cell("td", "B")]),
    ]);
    expect(isTableFilterable(noHeader)).toBe(false);

    const allHeader = schema.nodes.table.create(null, [
      schema.nodes.tr.create(null, [
        cell("th", "A", { rowspan: 2 }),
        cell("th", "B"),
      ]),
      schema.nodes.tr.create(null, [cell("th", "C")]),
    ]);
    expect(isTableFilterable(allHeader)).toBe(false);
  });

  it("keeps rowspan-linked rows together when sorting and filtering", () => {
    const merged = schema.nodes.table.create(null, [
      schema.nodes.tr.create(null, [cell("th", "Group"), cell("th", "Item")]),
      schema.nodes.tr.create(null, [
        cell("td", "Zebra", { rowspan: 2 }),
        cell("td", "first"),
      ]),
      schema.nodes.tr.create(null, [cell("td", "second")]),
      schema.nodes.tr.create(null, [cell("td", "Alpha"), cell("td", "solo")]),
    ]);

    expect(
      getSortedTableRows(merged, {
        column: 0,
        direction: TableSortDirection.Asc,
      })
    ).toEqual([3, 1, 2]);

    // Matching the second row of the spanned group keeps both rows visible.
    expect(
      getHiddenTableRows(merged, [
        {
          column: 1,
          operator: TableFilterOperator.Is,
          values: ["second"],
        },
      ])
    ).toEqual([3]);

    // Matching only Alpha hides the entire Zebra group together.
    expect(
      getHiddenTableRows(merged, [
        {
          column: 0,
          operator: TableFilterOperator.Is,
          values: ["Alpha"],
        },
      ])
    ).toEqual([1, 2]);
  });
});
