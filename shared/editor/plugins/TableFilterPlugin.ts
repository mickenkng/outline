import { t } from "i18next";
import type { Node } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { Plugin, PluginKey } from "prosemirror-state";
import { findTable, TableMap } from "prosemirror-tables";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { getEventTargetElement } from "../lib/eventTarget";
import { isRemoteTransaction } from "../lib/multiplayer";
import { cellWidget } from "../lib/table";
import {
  getHiddenTableRows,
  getSortedTableRows,
  getTableHeaders,
  getTableRowGroups,
  isEqualTableFilters,
  isTableFilterActive,
  isTableFilterable,
  mapTableColumnsByHeader,
  parseTableFilters,
  remapTableFilters,
} from "../lib/tableFilter";
import { findChildren } from "../queries/findChildren";
import { isInlineTransaction } from "../queries/isInlineTransaction";
import { hasTableRole } from "../queries/table";
import { cellBackgroundPresets, presetSwatch } from "../../utils/color";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { cn } from "../styles/utils";
import { TableSortDirection, type TableFilter, type TableSort } from "../types";

/** A summary of the filters and sort on a table. */
interface TableFilterSummary {
  /** The filters in effect for the current reader. */
  filters: TableFilter[];
  /** The local sort in effect for the current reader, if any. */
  sort: TableSort | null;
  /** Whether the current reader changed the filters from the saved filters. */
  isModified: boolean;
  /** The number of rows shown, not including the header row. */
  visibleRows: number;
  /** The number of rows, not including the header row. */
  totalRows: number;
}

/** A column of a table. */
export interface TableFilterTarget {
  /** The position of the table. */
  pos: number;
  /** The index of the column. */
  column: number;
}

/** The state of the table filter plugin. */
interface TableFilterPluginState {
  /** Filters set by the current reader, by table position. */
  local: ReadonlyMap<number, TableFilter[]>;
  /** Sort rules set by the current reader, by table position. */
  localSort: ReadonlyMap<number, TableSort>;
  /** Summaries of the tables that have filters or sort, by table position. */
  summaries: ReadonlyMap<number, TableFilterSummary>;
  /** The column whose filter/sort menu is open. */
  open: TableFilterTarget | null;
  /** The position of the table whose filters or sort the reader changed last. */
  changed: number | null;
  /** The decorations that hide rows and show filter/sort controls. */
  decorations: DecorationSet;
}

type TableFilterAction =
  | { type: "set"; pos: number; filters?: TableFilter[] }
  | { type: "setSort"; pos: number; sort: TableSort | null }
  | {
      type: "remap";
      pos: number;
      mapColumn: (column: number) => number | undefined;
    }
  | { type: "open"; target: TableFilterTarget }
  | { type: "close" };

/** The inputs and outputs of a build of table decorations. */
interface BuildContext {
  /** The positions of the rows that hold the selection. */
  selectionRows: ReadonlySet<number>;
  /** The filters of the current reader. */
  local: ReadonlyMap<number, TableFilter[]>;
  /** The sort rules of the current reader. */
  localSort: ReadonlyMap<number, TableSort>;
  /** The column whose filter menu is open. */
  open: TableFilterTarget | null;
  /** The list to add decorations to. */
  decorations: Decoration[];
  /** The map to add summaries to. */
  summaries: Map<number, TableFilterSummary>;
}

/** The key of the table filter plugin. */
export const tableFilterPluginKey = new PluginKey<TableFilterPluginState>(
  "table-filter"
);

/**
 * Set the filters of a table for the current reader only. The document does
 * not change.
 *
 * @param tr the transaction.
 * @param pos the position of the table.
 * @param filters the filters.
 * @returns the transaction.
 */
export function setLocalTableFilters(
  tr: Transaction,
  pos: number,
  filters: TableFilter[]
): Transaction {
  return setAction(tr, { type: "set", pos, filters });
}

/**
 * Set or clear the local sort of a table for the current reader only. The
 * document does not change.
 *
 * @param tr the transaction.
 * @param pos the position of the table.
 * @param sort the sort rule, or null to restore original row order.
 * @returns the transaction.
 */
export function setLocalTableSort(
  tr: Transaction,
  pos: number,
  sort: TableSort | null
): Transaction {
  return setAction(tr, { type: "setSort", pos, sort });
}

/**
 * Change the columns that the filters of a table apply to, in the saved
 * filters and in the filters of the current reader. Use this in a transaction
 * that inserts, removes or moves columns.
 *
 * @param tr the transaction.
 * @param pos the position of the table, after the transaction.
 * @param mapColumn returns the new index of a column, or undefined if removed.
 * @returns the transaction.
 */
export function remapTableColumnFilters(
  tr: Transaction,
  pos: number,
  mapColumn: (column: number) => number | undefined
): Transaction {
  const table = tr.doc.nodeAt(pos);
  if (table?.type.spec.tableRole === "table" && table.attrs.filters) {
    const filters = remapTableFilters(
      parseTableFilters(table.attrs.filters),
      mapColumn
    );
    tr.setNodeAttribute(pos, "filters", filters.length ? filters : null);
  }
  return setAction(tr, { type: "remap", pos, mapColumn });
}

/**
 * Open the filter menu for a column of a table.
 *
 * @param tr the transaction.
 * @param target the column.
 * @returns the transaction.
 */
export function openTableFilterMenu(
  tr: Transaction,
  target: TableFilterTarget
): Transaction {
  return setAction(tr, { type: "open", target });
}

/**
 * Close the open table filter menu.
 *
 * @param tr the transaction.
 * @returns the transaction.
 */
export function closeTableFilterMenu(tr: Transaction): Transaction {
  return setAction(tr, { type: "close" });
}

/**
 * Get the rows of a table that filters hide from the current reader.
 *
 * @param state the editor state.
 * @param pos the position of the table.
 * @returns the indexes of the hidden rows.
 */
export function getFilteredTableRows(
  state: EditorState,
  pos: number
): Set<number> {
  const rows = new Set<number>();
  const table = state.doc.nodeAt(pos);
  const decorations = tableFilterPluginKey.getState(state)?.decorations;
  if (!table || !decorations) {
    return rows;
  }

  const filtered = decorations.find(
    pos + 1,
    pos + table.nodeSize - 1,
    (spec) => !!spec.filtered
  );
  table.forEach((_row, offset, index) => {
    const rowPos = pos + 1 + offset;
    if (filtered.some((decoration) => decoration.from === rowPos)) {
      rows.add(index);
    }
  });
  return rows;
}

/**
 * A plugin that hides the rows of tables that do not meet their filters. The
 * filters saved on a table apply for everyone, and each reader can change them
 * for themselves without changing the document.
 */
export class TableFilterPlugin extends Plugin<TableFilterPluginState> {
  constructor() {
    super({
      key: tableFilterPluginKey,
      state: {
        init: (_, state) => {
          const context: BuildContext = {
            selectionRows: getSelectionRows(state),
            local: new Map(),
            localSort: new Map(),
            open: null,
            decorations: [],
            summaries: new Map(),
          };
          buildTables(state.doc, 0, context);

          return {
            local: context.local,
            localSort: context.localSort,
            summaries: context.summaries,
            open: null,
            changed: null,
            decorations: DecorationSet.create(state.doc, context.decorations),
          };
        },
        apply,
      },
      props: {
        decorations(state) {
          return this.getState(state)?.decorations;
        },
        handleDOMEvents: {
          click(view, event) {
            // In view mode, clicking anywhere on a table header cell opens the
            // Excel-like sort & filter menu for that column.
            if (view.editable) {
              return false;
            }

            const target = getEventTargetElement(event);
            if (
              !target ||
              target.closest("a, button, input, select, textarea")
            ) {
              return false;
            }

            const headerCell = target.closest("th");
            if (!headerCell) {
              return false;
            }

            let cellPos: number;
            try {
              cellPos = view.posAtDOM(headerCell, 0);
            } catch {
              return false;
            }

            const resolved = view.state.doc.resolve(cellPos);
            const table = findTable(resolved);
            if (!table || !isTableFilterable(table.node)) {
              return false;
            }

            const map = TableMap.get(table.node);
            const tableStart = table.pos + 1;
            let column = -1;
            for (let col = 0; col < map.width; col++) {
              const headerStart = tableStart + map.map[col];
              const headerNode = table.node.nodeAt(map.map[col]);
              if (
                headerNode &&
                cellPos >= headerStart &&
                cellPos < headerStart + headerNode.nodeSize
              ) {
                column = col;
                break;
              }
            }

            if (column === -1) {
              return false;
            }

            event.preventDefault();
            const { open } = tableFilterPluginKey.getState(view.state) ?? {};
            view.dispatch(
              open?.pos === table.pos && open.column === column
                ? closeTableFilterMenu(view.state.tr)
                : openTableFilterMenu(view.state.tr, {
                    pos: table.pos,
                    column,
                  })
            );
            return true;
          },
        },
      },
      view(editorView) {
        syncSortedTablesInDOM(editorView);
        return {
          update(view) {
            syncSortedTablesInDOM(view);
          },
        };
      },
    });
  }
}

function setAction(tr: Transaction, action: TableFilterAction) {
  const existing: TableFilterAction | TableFilterAction[] | undefined =
    tr.getMeta(tableFilterPluginKey);
  const next = existing
    ? Array.isArray(existing)
      ? [...existing, action]
      : [existing, action]
    : [action];

  return tr.setMeta(tableFilterPluginKey, next).setMeta("addToHistory", false);
}

function saveTableFilters(state: EditorState, pos: number) {
  const summary = tableFilterPluginKey.getState(state)?.summaries.get(pos);
  if (!summary) {
    return undefined;
  }

  const filters = summary.filters.filter(isTableFilterActive);
  return setAction(
    state.tr.setNodeAttribute(pos, "filters", filters.length ? filters : null),
    { type: "set", pos }
  );
}

function apply(
  tr: Transaction,
  prev: TableFilterPluginState,
  oldState: EditorState,
  state: EditorState
): TableFilterPluginState {
  const rawAction: TableFilterAction | TableFilterAction[] | undefined =
    tr.getMeta(tableFilterPluginKey);
  const actions: TableFilterAction[] = rawAction
    ? Array.isArray(rawAction)
      ? rawAction
      : [rawAction]
    : [];
  if (!actions.length && !tr.docChanged && !tr.selectionSet) {
    return prev;
  }

  let { local, localSort, summaries, open, changed, decorations } = prev;
  let rebuildAll = false;

  // The positions of the tables to build again.
  const stale = new Set<number>();

  if (tr.docChanged) {
    const isRemote = isRemoteTransaction(tr, state);
    const mapPos = createPositionMapper(tr, isRemote);

    const isStructural = isRemote || !isInlineTransaction(tr, hasTableRole);
    const hasRemapAction = actions.some((action) => action.type === "remap");

    // Undo and remote edits can move columns without a remap, so the columns
    // of the filters of the reader are found again by their header.
    const mapColumns = (pos: number, next: number) => {
      const before = tr.before.nodeAt(pos);
      const after = tr.doc.nodeAt(next);
      return hasRemapAction ||
        !isStructural ||
        !before ||
        !after ||
        before === after
        ? undefined
        : mapTableColumnsByHeader(before, after);
    };

    if (local.size) {
      const next = new Map<number, TableFilter[]>();
      local.forEach((filters, pos) => {
        const mapped = mapPos(pos);
        if (mapped === undefined) {
          return;
        }
        const mapColumn = mapColumns(pos, mapped);
        next.set(
          mapped,
          mapColumn ? remapTableFilters(filters, mapColumn) : filters
        );
      });
      local = next;
    }

    if (localSort.size) {
      const next = new Map<number, TableSort>();
      localSort.forEach((sort, pos) => {
        const mapped = mapPos(pos);
        if (mapped === undefined) {
          return;
        }
        const mapColumn = mapColumns(pos, mapped);
        const column = mapColumn ? mapColumn(sort.column) : sort.column;
        if (column !== undefined) {
          next.set(mapped, { ...sort, column });
        }
      });
      localSort = next;
    }

    if (open) {
      const pos = mapPos(open.pos);
      const mapColumn =
        pos === undefined ? undefined : mapColumns(open.pos, pos);
      const column = mapColumn ? mapColumn(open.column) : open.column;
      open = pos !== undefined && column !== undefined ? { pos, column } : null;
    }
    changed = changed === null ? null : (mapPos(changed) ?? null);

    if (isStructural) {
      rebuildAll = true;
    } else {
      decorations = decorations.map(tr.mapping, tr.doc);
      summaries = mapKeys(summaries, mapPos);

      // Edits to the text of a filtered table can change which rows match.
      prev.summaries.forEach((_, pos) => {
        const next = mapPos(pos);
        if (
          next !== undefined &&
          tr.before.nodeAt(pos) !== tr.doc.nodeAt(next)
        ) {
          stale.add(next);
        }
      });
    }
  }

  for (const action of actions) {
    switch (action.type) {
      case "set": {
        const next = new Map(local);
        if (action.filters) {
          next.set(action.pos, action.filters);
        } else {
          next.delete(action.pos);
        }
        local = next;
        changed = action.pos;
        stale.add(action.pos);
        break;
      }
      case "setSort": {
        const next = new Map(localSort);
        if (action.sort) {
          next.set(action.pos, action.sort);
        } else {
          next.delete(action.pos);
        }
        localSort = next;
        changed = action.pos;
        stale.add(action.pos);
        break;
      }
      case "remap": {
        const filters = local.get(action.pos);
        if (filters) {
          local = new Map(local).set(
            action.pos,
            remapTableFilters(filters, action.mapColumn)
          );
        }
        const sort = localSort.get(action.pos);
        if (sort) {
          const column = action.mapColumn(sort.column);
          const nextSort = new Map(localSort);
          if (column === undefined) {
            nextSort.delete(action.pos);
          } else {
            nextSort.set(action.pos, { ...sort, column });
          }
          localSort = nextSort;
        }
        if (open?.pos === action.pos) {
          const column = action.mapColumn(open.column);
          open = column === undefined ? null : { ...open, column };
        }
        stale.add(action.pos);
        break;
      }
      case "open":
      case "close":
        // The button of the open menu stays shown.
        if (open) {
          stale.add(open.pos);
        }
        open = action.type === "open" ? action.target : null;
        if (open) {
          stale.add(open.pos);
        }
        break;
    }
  }

  // The rows that hold the selection are never hidden, so that a row does
  // not disappear while it is edited.
  if (!rebuildAll && summaries.size && (tr.selectionSet || tr.docChanged)) {
    const oldRows = [...getSelectionRows(oldState)].map((row) =>
      tr.mapping.map(row)
    );
    const newRows = getSelectionRows(state);
    const changedRows = [
      ...oldRows.filter((row) => !newRows.has(row)),
      ...[...newRows].filter((row) => !oldRows.includes(row)),
    ];

    for (const row of changedRows) {
      const pos = findTable(state.doc.resolve(row))?.pos;
      if (pos !== undefined && summaries.has(pos)) {
        stale.add(pos);
      }
    }
  }

  if (!rebuildAll && !stale.size) {
    return { local, localSort, summaries, open, changed, decorations };
  }

  const context: BuildContext = {
    selectionRows: getSelectionRows(state),
    local,
    localSort,
    open,
    decorations: [],
    summaries: new Map(),
  };

  if (rebuildAll || stale.size > 1) {
    buildTables(state.doc, 0, context);
    return {
      local,
      localSort,
      summaries: context.summaries,
      open,
      changed,
      decorations: DecorationSet.create(state.doc, context.decorations),
    };
  }

  // Build a single table, and the tables inside it, in place of their old
  // decorations.
  const [pos] = stale;
  const table = state.doc.nodeAt(pos);
  if (table?.type.spec.tableRole === "table") {
    const end = pos + table.nodeSize;
    summaries.forEach((summary, key) => {
      if (key < pos || key >= end) {
        context.summaries.set(key, summary);
      }
    });
    buildTable(table, pos, context);
    buildTables(table, pos + 1, context);
    decorations = decorations
      .remove(decorations.find(pos + 1, end))
      .add(state.doc, context.decorations);
    summaries = context.summaries;
  }

  return { local, localSort, summaries, open, changed, decorations };
}

/**
 * Build the decorations and summaries of the tables inside a node.
 *
 * @param node the node to search.
 * @param start the position of the start of the node content.
 * @param context the build inputs and outputs.
 */
function buildTables(node: Node, start: number, context: BuildContext) {
  node.descendants((child, offset) => {
    if (child.type.spec.tableRole === "table") {
      buildTable(child, start + offset, context);
      return true;
    }
    return child.isBlock && !child.isTextblock;
  });
}

function buildTable(node: Node, pos: number, context: BuildContext) {
  if (!isTableFilterable(node)) {
    return;
  }

  const { selectionRows, local, localSort, open, decorations, summaries } =
    context;
  const map = TableMap.get(node);
  const tableStart = pos + 1;
  const saved = parseTableFilters(node.attrs.filters);
  const localFilters = local.get(pos);
  const filters = (localFilters ?? saved).filter(
    (filter) => filter.column < map.width
  );
  const rawSort = localSort.get(pos) ?? null;
  const sort = rawSort && rawSort.column < map.width ? rawSort : null;
  const activeColumns = new Set(
    filters.filter(isTableFilterActive).map((filter) => filter.column)
  );

  // A cell that spans several columns holds the button of the first one.
  for (let column = 0; column < map.width; column++) {
    if (column > 0 && map.map[column - 1] === map.map[column]) {
      continue;
    }
    const columnSort = sort?.column === column ? sort : null;
    decorations.push(
      buildFilterButton(
        tableStart + map.map[column],
        column,
        activeColumns.has(column),
        open?.pos === pos && open.column === column,
        columnSort
      )
    );
  }

  if (!saved.length && !localFilters && !sort) {
    return;
  }

  const { headerRows, bodyGroups } = getTableRowGroups(node);
  const hidden = new Set(getHiddenTableRows(node, filters));

  // If the selection is inside a rowspan-linked group, keep the entire group
  // visible so hiding part of it cannot break vertical cell spans.
  const rowPositions: number[] = [];
  node.forEach((_row, offset) => {
    rowPositions.push(tableStart + offset);
  });
  for (const group of bodyGroups) {
    let hasSelection = false;
    for (let row = group.start; row <= group.end; row++) {
      if (selectionRows.has(rowPositions[row])) {
        hasSelection = true;
        break;
      }
    }
    if (hasSelection) {
      for (let row = group.start; row <= group.end; row++) {
        hidden.delete(row);
      }
    }
  }

  let visibleRows = 0;

  node.forEach((row, offset, index) => {
    const rowPos = tableStart + offset;
    if (index < headerRows) {
      return;
    }
    const isHidden = hidden.has(index);
    if (isHidden) {
      decorations.push(
        Decoration.node(
          rowPos,
          rowPos + row.nodeSize,
          { class: EditorStyleHelper.tableRowFiltered },
          { filtered: true }
        )
      );
    } else {
      visibleRows++;
    }
  });

  const summary: TableFilterSummary = {
    filters,
    sort,
    isModified:
      localFilters !== undefined && !isEqualTableFilters(localFilters, saved),
    visibleRows,
    totalRows: map.height - headerRows,
  };
  summaries.set(pos, summary);

  if (activeColumns.size > 0 || summary.isModified || sort) {
    decorations.push(
      buildFilterBar(pos + node.nodeSize, summary, activeColumns.size)
    );
  }
}

function buildFilterButton(
  cellPos: number,
  column: number,
  active: boolean,
  expanded: boolean,
  sort: TableSort | null
) {
  const sortDirection = sort?.direction;
  const className = cn(EditorStyleHelper.tableFilterButton, {
    active: active || !!sort,
    expanded,
    "sort-asc": sortDirection === TableSortDirection.Asc,
    "sort-desc": sortDirection === TableSortDirection.Desc,
    "sort-color": sortDirection === TableSortDirection.Color,
  });

  return cellWidget(
    cellPos,
    (view, getPos) => {
      const button = buildButton(className, () => {
        const widgetPos = getPos();
        const pos =
          widgetPos === undefined
            ? undefined
            : findTable(view.state.doc.resolve(widgetPos))?.pos;
        if (pos === undefined) {
          return;
        }

        const { open } = tableFilterPluginKey.getState(view.state) ?? {};
        view.dispatch(
          open?.pos === pos && open.column === column
            ? closeTableFilterMenu(view.state.tr)
            : openTableFilterMenu(view.state.tr, { pos, column })
        );
      });
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute(
        "aria-label",
        active || sort
          ? t("Change column sort or filter")
          : t("Sort or filter column")
      );
      if (sortDirection === TableSortDirection.Color && sort?.color) {
        button.style.setProperty(
          "--sort-color",
          presetSwatch(cellBackgroundPresets, sort.color)
        );
      }
      return button;
    },
    {
      key: cn(className, column, sort?.color ?? ""),
      ignoreSelection: true,
      stopEvent: () => true,
    }
  );
}

function buildFilterBar(
  pos: number,
  summary: TableFilterSummary,
  activeCount: number
) {
  const { visibleRows, totalRows, isModified, sort } = summary;
  const sortKey = sort
    ? `${sort.column}-${sort.direction}-${sort.color ?? ""}`
    : "none";

  return Decoration.widget(
    pos,
    (view, getPos) => {
      const getTablePos = () => {
        const widgetPos = getPos();
        const table =
          widgetPos === undefined
            ? undefined
            : view.state.doc.resolve(widgetPos).nodeBefore;
        return widgetPos !== undefined && table
          ? widgetPos - table.nodeSize
          : undefined;
      };

      const bar = document.createElement("div");
      bar.className = cn(EditorStyleHelper.tableFilterBar, {
        inactive: activeCount === 0 && !sort,
      });

      const parts: string[] = [];
      if (sort) {
        if (sort.direction === TableSortDirection.Asc) {
          parts.push(t("Sorted ascending"));
        } else if (sort.direction === TableSortDirection.Desc) {
          parts.push(t("Sorted descending"));
        } else {
          parts.push(t("Sorted by color"));
        }
      }
      if (activeCount) {
        parts.push(t("{{ count }} filter applied", { count: activeCount }));
        parts.push(
          t("{{ visible }} of {{ count }} rows", {
            visible: visibleRows,
            count: totalRows,
          })
        );
      } else if (!sort) {
        parts.push(t("Filters cleared for you"));
      }

      const label = document.createElement("span");
      label.textContent = parts.join(" · ");
      bar.appendChild(label);

      if (activeCount || sort) {
        const clear = buildButton("clear", () => {
          const tablePos = getTablePos();
          if (tablePos !== undefined) {
            let tr = view.state.tr;
            if (activeCount) {
              tr = setLocalTableFilters(tr, tablePos, []);
            }
            if (sort) {
              tr = setLocalTableSort(tr, tablePos, null);
            }
            view.dispatch(tr);
          }
        });
        clear.textContent = t("Clear");
        bar.appendChild(clear);
      }

      if (isModified) {
        const save = buildButton("save", () => {
          const tablePos = getTablePos();
          const tr =
            view.editable && tablePos !== undefined
              ? saveTableFilters(view.state, tablePos)
              : undefined;
          if (tr) {
            view.dispatch(tr);
          }
        });
        save.textContent = t("Save for everyone");
        bar.appendChild(save);
      }

      return bar;
    },
    {
      side: -1,
      key: `table-filter-bar-${activeCount}-${visibleRows}-${totalRows}-${isModified}-${sortKey}`,
      ignoreSelection: true,
      stopEvent: () => true,
    }
  );
}

/**
 * Reorders `<tr>` body elements in each table's `<tbody>` to match the active
 * local sort in view mode, or restores original document order when sort is
 * cleared.
 *
 * @param view the ProseMirror editor view.
 */
function syncSortedTablesInDOM(view: EditorView): void {
  const pluginState = tableFilterPluginKey.getState(view.state);
  if (!pluginState) {
    return;
  }

  view.state.doc.descendants((node, pos) => {
    if (node.type.spec.tableRole !== "table") {
      return node.isBlock && !node.isTextblock;
    }

    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) {
      return true;
    }

    const tbody = dom.querySelector("tbody");
    if (!tbody) {
      return true;
    }

    const sort = !view.editable
      ? (pluginState.localSort.get(pos) ?? null)
      : null;
    const { headerRows } = getTableRowGroups(node);
    const tableStart = pos + 1;

    // Resolve each body row's DOM element directly from ProseMirror so we
    // always know the canonical document order even after DOM reordering.
    const byIndex = new Map<number, HTMLTableRowElement>();
    const canonicalBodyRows: HTMLTableRowElement[] = [];
    node.forEach((_row, offset, index) => {
      if (index < headerRows) {
        return;
      }
      const rowDom = view.nodeDOM(tableStart + offset);
      if (
        rowDom instanceof HTMLTableRowElement &&
        rowDom.parentElement === tbody
      ) {
        byIndex.set(index, rowDom);
        canonicalBodyRows.push(rowDom);
      }
    });

    const rows = Array.from(tbody.children).filter(
      (child): child is HTMLTableRowElement => child.tagName === "TR"
    );
    const bodyRows = rows.slice(headerRows);
    const hasCanonicalMap = canonicalBodyRows.length === bodyRows.length;

    if (bodyRows.length <= 1) {
      delete tbody.dataset.sorted;
      return true;
    }

    if (!sort) {
      if (tbody.dataset.sorted === "true") {
        if (hasCanonicalMap) {
          for (const tr of canonicalBodyRows) {
            tbody.appendChild(tr);
            delete tr.dataset.sortRowIndex;
          }
        } else if (
          bodyRows.every((tr) => tr.dataset.sortRowIndex !== undefined)
        ) {
          const ordered = [...bodyRows].sort(
            (a, b) =>
              Number(a.dataset.sortRowIndex) - Number(b.dataset.sortRowIndex)
          );
          for (const tr of ordered) {
            tbody.appendChild(tr);
            delete tr.dataset.sortRowIndex;
          }
        }
        delete tbody.dataset.sorted;
      }
      return true;
    }

    if (!hasCanonicalMap) {
      byIndex.clear();
      bodyRows.forEach((tr, i) => {
        const idx =
          tr.dataset.sortRowIndex !== undefined
            ? Number(tr.dataset.sortRowIndex)
            : i + headerRows;
        tr.dataset.sortRowIndex = String(idx);
        byIndex.set(idx, tr);
      });
    } else {
      byIndex.forEach((tr, idx) => {
        tr.dataset.sortRowIndex = String(idx);
      });
    }

    const desiredOrder = getSortedTableRows(node, sort);
    tbody.dataset.sorted = "true";
    for (const rowIndex of desiredOrder) {
      const tr = byIndex.get(rowIndex);
      if (tr) {
        tbody.appendChild(tr);
      }
    }

    return true;
  });
}

/**
 * Build a button that does not take the focus from the editor on press.
 */
function buildButton(className: string, onClick: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

function getSelectionRows(state: EditorState): Set<number> {
  const rows = new Set<number>();
  const { $head } = state.selection;
  for (let depth = $head.depth; depth > 0; depth--) {
    if ($head.node(depth).type.spec.tableRole === "row") {
      rows.add($head.before(depth));
    }
  }
  return rows;
}

/**
 * Create a function that maps the position of a table through a transaction.
 * Remote transactions replace the whole document, so a table is found by its
 * headers and its order among the tables with the same headers instead.
 */
function createPositionMapper(
  tr: Transaction,
  isRemote: boolean
): (pos: number) => number | undefined {
  if (isRemote) {
    let before: TableIdentity[] | undefined;
    let after: TableIdentity[] | undefined;
    return (pos) => {
      before ??= getTableIdentities(tr.before);
      after ??= getTableIdentities(tr.doc);
      const table = before.find((identity) => identity.pos === pos);
      if (!table) {
        return undefined;
      }

      const index = before
        .filter((identity) => identity.key === table.key)
        .indexOf(table);
      return after.filter((identity) => identity.key === table.key)[index]?.pos;
    };
  }

  return (pos) => {
    const mapped = tr.mapping.map(pos, 1);
    return tr.doc.nodeAt(mapped)?.type.spec.tableRole === "table"
      ? mapped
      : undefined;
  };
}

interface TableIdentity {
  /** The position of the table. */
  pos: number;
  /** The headers of the table. */
  key: string;
}

function getTableIdentities(doc: Node): TableIdentity[] {
  return findChildren(
    doc,
    (node) => node.type.spec.tableRole === "table",
    true
  ).map(({ node, pos }) => ({
    pos,
    key: JSON.stringify(getTableHeaders(node)),
  }));
}

function mapKeys<T>(
  map: ReadonlyMap<number, T>,
  mapPos: (pos: number) => number | undefined
): ReadonlyMap<number, T> {
  if (!map.size) {
    return map;
  }

  const next = new Map<number, T>();
  map.forEach((value, pos) => {
    const mapped = mapPos(pos);
    if (mapped !== undefined) {
      next.set(mapped, value);
    }
  });
  return next;
}
