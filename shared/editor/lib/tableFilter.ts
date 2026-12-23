import type { Node } from "prosemirror-model";
import { TableMap } from "prosemirror-tables";
import { cellBackgroundValue } from "./table";
import {
  TableFilterOperator,
  TableSortDirection,
  type TableFilter,
  type TableSort,
} from "../types";

/** Sentinel value representing cells without a background color. */
export const NO_CELL_COLOR = "";

const operators = Object.values(TableFilterOperator);

/**
 * Get the filter operator for a value.
 *
 * @param value the value to read.
 * @returns the operator, or undefined if the value is not an operator.
 */
export function parseTableFilterOperator(
  value: unknown
): TableFilterOperator | undefined {
  return operators.find((operator) => operator === value);
}

/**
 * Normalize a value so that values that differ only by case or whitespace are
 * the same.
 *
 * @param value the value.
 * @returns the normalized value.
 */
export function toFilterKey(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

/**
 * Normalize a cell background color to its canonical preset name or lowercase
 * hex, or empty string for no fill.
 *
 * @param color the color string or null/undefined.
 * @returns the normalized color key.
 */
export function normalizeCellColor(color: string | null | undefined): string {
  const trimmed = color?.trim();
  if (!trimmed) {
    return NO_CELL_COLOR;
  }
  return cellBackgroundValue(trimmed).toLowerCase();
}

/**
 * Get the normalized background color of a table cell, or null if it has no
 * background mark.
 *
 * @param cell the table cell node.
 * @returns the canonical preset name or hex background color, or null.
 */
export function getCellBackgroundColor(cell: Node): string | null {
  const marks = cell.attrs.marks;
  if (!Array.isArray(marks)) {
    return null;
  }

  for (const mark of marks) {
    if (
      mark &&
      typeof mark === "object" &&
      mark.type === "background" &&
      typeof mark.attrs?.color === "string" &&
      mark.attrs.color.trim()
    ) {
      return normalizeCellColor(mark.attrs.color) || null;
    }
  }

  return null;
}

/**
 * Get the text of a table cell, with whitespace collapsed, for use as a filter
 * value.
 *
 * @param cell the table cell node.
 * @returns the text of the cell.
 */
export function getCellValue(cell: Node): string {
  const parts: string[] = [];
  cell.descendants((node) => {
    if (node.isText) {
      parts.push(node.text ?? "");
      return false;
    }

    // Inline atoms such as emoji can have no text content, so they are read
    // from their leaf text.
    const { leafText } = node.type.spec;
    if (node.isInline && leafText && !node.textContent) {
      parts.push(leafText(node));
      return false;
    }
    if (node.isBlock && parts.length) {
      parts.push(" ");
    }
    return true;
  });
  return parts.join("").replace(/\s+/g, " ").trim();
}

/**
 * Parse the filters stored on a table node. Invalid entries are left out, and
 * each column keeps only its first filter.
 *
 * @param value the stored value.
 * @returns the valid filters.
 */
export function parseTableFilters(value: unknown): TableFilter[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const filters: TableFilter[] = [];
  const columns = new Set<number>();

  for (const item of value) {
    if (
      typeof item !== "object" ||
      item === null ||
      !("column" in item) ||
      !("operator" in item)
    ) {
      continue;
    }

    const { column } = item;
    const operator = parseTableFilterOperator(item.operator);
    if (
      typeof column !== "number" ||
      !Number.isInteger(column) ||
      column < 0 ||
      columns.has(column) ||
      !operator
    ) {
      continue;
    }

    const values: unknown[] =
      "values" in item && Array.isArray(item.values) ? item.values : [];

    columns.add(column);
    filters.push({
      column,
      operator,
      values: values.filter((v): v is string => typeof v === "string"),
    });
  }

  return filters;
}

/**
 * Whether a filter hides any rows. A filter that compares with values does
 * nothing until a value is chosen.
 *
 * @param filter the filter.
 * @returns true if the filter is active.
 */
export function isTableFilterActive(filter: TableFilter): boolean {
  if (isTextOperator(filter.operator)) {
    return !!filter.values[0]?.trim();
  }
  if (isListOperator(filter.operator) || isColorOperator(filter.operator)) {
    return filter.values.length > 0;
  }
  return true;
}

/**
 * Whether an operator compares cells with a list of chosen values.
 *
 * @param operator the operator.
 * @returns true for the "is" and "is not" operators.
 */
export function isListOperator(operator: TableFilterOperator): boolean {
  return (
    operator === TableFilterOperator.Is ||
    operator === TableFilterOperator.IsNot
  );
}

/**
 * Whether an operator compares cells with a list of chosen background colors.
 *
 * @param operator the operator.
 * @returns true for the "color is" and "color is not" operators.
 */
export function isColorOperator(operator: TableFilterOperator): boolean {
  return (
    operator === TableFilterOperator.ColorIs ||
    operator === TableFilterOperator.ColorIsNot
  );
}

/**
 * Whether an operator compares cells with a text that the reader types.
 *
 * @param operator the operator.
 * @returns true for the "contains" and "does not contain" operators.
 */
export function isTextOperator(operator: TableFilterOperator): boolean {
  return (
    operator === TableFilterOperator.Contains ||
    operator === TableFilterOperator.DoesNotContain
  );
}

/**
 * Whether two lists of filters have the same effect.
 *
 * @param a the first list of filters.
 * @param b the second list of filters.
 * @returns true if the filters are equal.
 */
export function isEqualTableFilters(a: TableFilter[], b: TableFilter[]) {
  const serialize = (filters: TableFilter[]) =>
    JSON.stringify(
      filters
        .filter(isTableFilterActive)
        .map((filter) => ({
          ...filter,
          values: filter.values.map(toFilterKey).sort(),
        }))
        .sort((x, y) => x.column - y.column)
    );

  return serialize(a) === serialize(b);
}

/** A contiguous range of row indexes linked by `rowspan` (inclusive). */
export interface TableRowGroup {
  start: number;
  end: number;
}

/**
 * Partition a table's rows into its leading header band and contiguous body
 * row groups linked by `rowspan`. Keeping rows in the same group together
 * prevents sorting or filtering from splitting a vertically merged cell.
 *
 * @param table the table node.
 * @returns the number of leading header rows and the body row groups.
 */
export function getTableRowGroups(table: Node): {
  headerRows: number;
  bodyGroups: TableRowGroup[];
} {
  const map = TableMap.get(table);
  if (map.height === 0) {
    return { headerRows: 0, bodyGroups: [] };
  }

  // Track the furthest row reached by any cell starting at each row.
  const maxEnd = Array.from({ length: map.height }, (_, row) => row);

  const seen = new Set<number>();
  for (let row = 0; row < map.height; row++) {
    for (let col = 0; col < map.width; col++) {
      const offset = map.map[row * map.width + col];
      if (seen.has(offset)) {
        continue;
      }
      seen.add(offset);
      const cell = table.nodeAt(offset);
      const rowspan = cell?.attrs.rowspan ?? 1;
      if (rowspan > 1) {
        const end = Math.min(map.height - 1, row + rowspan - 1);
        if (end > maxEnd[row]) {
          maxEnd[row] = end;
        }
      }
    }
  }

  const groups: TableRowGroup[] = [];
  let start = 0;
  let end = maxEnd[0];
  for (let row = 1; row < map.height; row++) {
    if (row <= end) {
      if (maxEnd[row] > end) {
        end = maxEnd[row];
      }
    } else {
      groups.push({ start, end });
      start = row;
      end = maxEnd[row];
    }
  }
  groups.push({ start, end });

  const headerRows = groups[0].end + 1;
  return {
    headerRows,
    bodyGroups: groups.slice(1),
  };
}

/**
 * Whether a table can be sorted and filtered. The table needs a header row
 * made of `header_cell` nodes and at least one body row group below the header
 * band. Merged cells (`colspan` and `rowspan`) are supported by keeping
 * rowspan-linked rows grouped together.
 *
 * @param table the table node.
 * @returns true if the table can be sorted and filtered.
 */
export function isTableFilterable(table: Node): boolean {
  if (table.childCount < 2) {
    return false;
  }

  const firstRow = table.child(0);
  if (firstRow.childCount === 0) {
    return false;
  }

  for (let index = 0; index < firstRow.childCount; index++) {
    const cell = firstRow.child(index);
    if (cell.type.spec.tableRole !== "header_cell") {
      return false;
    }
  }

  const { bodyGroups } = getTableRowGroups(table);
  return bodyGroups.length > 0;
}

/**
 * Get the text of each header cell of a table, by column.
 *
 * @param table the table node.
 * @returns the text of the header of each column.
 */
export function getTableHeaders(table: Node): string[] {
  const map = TableMap.get(table);
  return Array.from({ length: map.width }, (_, column) => {
    const cell = table.nodeAt(map.map[column]);
    return cell ? toFilterKey(getCellValue(cell)) : "";
  });
}

/**
 * Create a function that finds where a column of a table went after a change
 * that may have moved, added or removed columns, by matching header text.
 *
 * @param before the table before the change.
 * @param after the table after the change.
 * @returns returns the new index of a column, or undefined if it is not found.
 */
export function mapTableColumnsByHeader(
  before: Node,
  after: Node
): (column: number) => number | undefined {
  const old = getTableHeaders(before);
  const next = getTableHeaders(after);
  if (old.length === next.length && old.every((key, i) => key === next[i])) {
    return (column) => column;
  }

  return (column) => {
    const key = old[column];
    const matches = next.flatMap((k, i) => (k === key ? [i] : []));
    if (matches.length === 1 && old.filter((k) => k === key).length === 1) {
      return matches[0];
    }

    // A header whose text changed stays at its index, if nothing moved there.
    if (column < next.length && !old.includes(next[column])) {
      return column;
    }
    return undefined;
  };
}

/**
 * Get the rows of a table that the filters hide. The header row is never
 * hidden. The table must be filterable.
 *
 * @param table the table node.
 * @param filters the filters to apply.
 * @returns the indexes of the hidden rows.
 */
export function getHiddenTableRows(
  table: Node,
  filters: TableFilter[]
): number[] {
  const map = TableMap.get(table);
  const matchers = filters
    .filter(
      (filter) => isTableFilterActive(filter) && filter.column < map.width
    )
    .map((filter) => ({
      column: filter.column,
      isColor: isColorOperator(filter.operator),
      matches: createMatcher(filter),
    }));
  if (!matchers.length) {
    return [];
  }

  const { bodyGroups } = getTableRowGroups(table);
  const rowMatches = (row: number) =>
    matchers.every(({ column, isColor, matches }) => {
      const cell = table.nodeAt(map.map[row * map.width + column]);
      if (isColor) {
        return matches(
          cell
            ? normalizeCellColor(getCellBackgroundColor(cell))
            : NO_CELL_COLOR
        );
      }
      return matches(cell ? getCellValue(cell) : "");
    });

  const hidden: number[] = [];
  for (const group of bodyGroups) {
    let visible = false;
    for (let row = group.start; row <= group.end; row++) {
      if (rowMatches(row)) {
        visible = true;
        break;
      }
    }
    if (!visible) {
      for (let row = group.start; row <= group.end; row++) {
        hidden.push(row);
      }
    }
  }
  return hidden;
}

/**
 * Get the distinct values in a column of a table, below the header row. Values
 * that differ only by case or whitespace are the same, and the first is kept.
 *
 * @param table the table node.
 * @param column the index of the column.
 * @returns the values, sorted alphabetically.
 */
export function getTableColumnValues(table: Node, column: number): string[] {
  const map = TableMap.get(table);
  if (column < 0 || column >= map.width) {
    return [];
  }

  const { headerRows } = getTableRowGroups(table);
  const values = new Map<string, string>();
  for (let row = headerRows; row < map.height; row++) {
    const cell = table.nodeAt(map.map[row * map.width + column]);
    const value = cell ? getCellValue(cell) : "";
    if (!value) {
      continue;
    }

    const key = toFilterKey(value);
    if (!values.has(key)) {
      values.set(key, value);
    }
  }

  return [...values.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
}

/**
 * Get the distinct background colors present in a column below the header row.
 * Returns hex colors in order of first appearance, followed by `NO_CELL_COLOR`
 * if the column contains both colored and uncolored cells.
 *
 * @param table the table node.
 * @param column the index of the column.
 * @returns the distinct color keys present in the column.
 */
export function getTableColumnColors(table: Node, column: number): string[] {
  const map = TableMap.get(table);
  if (column < 0 || column >= map.width) {
    return [];
  }

  const { headerRows } = getTableRowGroups(table);
  const colors = new Set<string>();
  let hasEmpty = false;

  for (let row = headerRows; row < map.height; row++) {
    const cell = table.nodeAt(map.map[row * map.width + column]);
    const color = cell ? getCellBackgroundColor(cell) : null;
    if (color) {
      colors.add(color);
    } else {
      hasEmpty = true;
    }
  }

  if (!colors.size) {
    return [];
  }

  const result = [...colors];
  if (hasEmpty) {
    result.push(NO_CELL_COLOR);
  }
  return result;
}

/**
 * Compute the sorted order of body row indexes for a table according to an
 * Excel-like sort rule, keeping rowspan-linked row groups together:
 * - `Asc` / `Desc`: natural numeric-aware sort with empty cells always last.
 * - `Color`: rows matching `sort.color` are placed on top, preserving relative
 *   order within each group.
 *
 * @param table the table node.
 * @param sort the sort specification.
 * @returns the body row indexes in their sorted visual order.
 */
export function getSortedTableRows(table: Node, sort: TableSort): number[] {
  const map = TableMap.get(table);
  const { bodyGroups } = getTableRowGroups(table);

  const flattenGroups = (groups: TableRowGroup[]) => {
    const rows: number[] = [];
    for (const group of groups) {
      for (let row = group.start; row <= group.end; row++) {
        rows.push(row);
      }
    }
    return rows;
  };

  if (sort.column < 0 || sort.column >= map.width || bodyGroups.length <= 1) {
    return flattenGroups(bodyGroups);
  }

  const entries = bodyGroups.map((group) => {
    const cell = table.nodeAt(map.map[group.start * map.width + sort.column]);
    return {
      group,
      row: group.start,
      value: cell ? getCellValue(cell) : "",
      color: cell
        ? normalizeCellColor(getCellBackgroundColor(cell))
        : NO_CELL_COLOR,
    };
  });

  if (sort.direction === TableSortDirection.Color) {
    const targetColor = normalizeCellColor(sort.color);
    entries.sort((a, b) => {
      const aMatch = a.color === targetColor ? 0 : 1;
      const bMatch = b.color === targetColor ? 0 : 1;
      if (aMatch !== bMatch) {
        return aMatch - bMatch;
      }
      return a.row - b.row;
    });
    return flattenGroups(entries.map((entry) => entry.group));
  }

  const direction = sort.direction === TableSortDirection.Asc ? 1 : -1;

  entries.sort((a, b) => {
    const aEmpty = a.value === "";
    const bEmpty = b.value === "";
    if (aEmpty && bEmpty) {
      return a.row - b.row;
    }
    if (aEmpty) {
      return 1;
    }
    if (bEmpty) {
      return -1;
    }

    const cmp = a.value.localeCompare(b.value, undefined, {
      numeric: true,
      sensitivity: "base",
    });
    if (cmp !== 0) {
      return cmp * direction;
    }
    return a.row - b.row;
  });

  return flattenGroups(entries.map((entry) => entry.group));
}

/**
 * Change the columns that filters apply to, for example after a column is
 * moved. Filters on a column that is removed are left out.
 *
 * @param filters the filters.
 * @param mapColumn returns the new index of a column, or undefined if removed.
 * @returns the changed filters.
 */
export function remapTableFilters(
  filters: TableFilter[],
  mapColumn: (column: number) => number | undefined
): TableFilter[] {
  return filters.flatMap((filter) => {
    const column = mapColumn(filter.column);
    return column === undefined ? [] : [{ ...filter, column }];
  });
}

/**
 * Create a function that checks whether a cell value meets a filter.
 *
 * @param filter the filter.
 * @returns a function that takes the text or normalized color of a cell and
 * returns true if it meets the filter.
 */
function createMatcher(filter: TableFilter): (value: string) => boolean {
  switch (filter.operator) {
    case TableFilterOperator.Is:
    case TableFilterOperator.IsNot: {
      const keys = new Set(filter.values.map(toFilterKey));
      const is = filter.operator === TableFilterOperator.Is;

      // Cell values have whitespace collapsed, so only the case differs.
      return (value) => keys.has(value.toLocaleLowerCase()) === is;
    }
    case TableFilterOperator.ColorIs:
    case TableFilterOperator.ColorIsNot: {
      const keys = new Set(filter.values.map(normalizeCellColor));
      const is = filter.operator === TableFilterOperator.ColorIs;
      return (value) => keys.has(normalizeCellColor(value)) === is;
    }
    case TableFilterOperator.Contains:
    case TableFilterOperator.DoesNotContain: {
      const key = toFilterKey(filter.values[0] ?? "");
      const contains = filter.operator === TableFilterOperator.Contains;
      return (value) => value.toLocaleLowerCase().includes(key) === contains;
    }
    case TableFilterOperator.IsEmpty:
      return (value) => value === "";
    case TableFilterOperator.IsNotEmpty:
      return (value) => value !== "";
    default:
      return () => true;
  }
}
