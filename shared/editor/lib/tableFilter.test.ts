import { Schema, type Node } from "prosemirror-model";
import {
  getHiddenTableRows,
  getSortedTableRows,
  getTableColumnColors,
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
