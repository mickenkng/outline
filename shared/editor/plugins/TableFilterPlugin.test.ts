import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { describe, expect, it } from "vitest";
import { doc, table, td, th, tr } from "@shared/test/editor";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { TableFilterOperator, TableSortDirection } from "../types";
import {
  setLocalTableFilters,
  setLocalTableSort,
  TableFilterPlugin,
  tableFilterPluginKey,
} from "./TableFilterPlugin";

describe.runIf(typeof document !== "undefined")(
  "TableFilterPlugin read-mode sorting and clearing",
  () => {
    const mountReadOnlyTable = () => {
      const content = doc([
        table([
          tr([th("Name"), th("Score")]),
          tr([td("Charlie"), td("20")]),
          tr([td("Alpha"), td("30")]),
          tr([td("Bravo"), td("10")]),
        ]),
      ]);

      const host = document.createElement("div");
      document.body.appendChild(host);

      const view = new EditorView(host, {
        state: EditorState.create({
          doc: content,
          plugins: [new TableFilterPlugin()],
        }),
        editable: () => false,
      });

      const getBodyRowLabels = () => {
        const tbody = view.dom.querySelector("tbody");
        if (!tbody) {
          return [];
        }
        return Array.from(tbody.children)
          .slice(1)
          .map((row) => row.querySelector("td")?.textContent?.trim() ?? "");
      };

      return {
        view,
        getBodyRowLabels,
        cleanup() {
          view.destroy();
          host.remove();
        },
      };
    };

    it("restores original row order immediately when clicking Clear after sorting ascending or descending", () => {
      const { view, getBodyRowLabels, cleanup } = mountReadOnlyTable();

      try {
        expect(getBodyRowLabels()).toEqual(["Charlie", "Alpha", "Bravo"]);

        // Sort ascending by Name.
        view.dispatch(
          setLocalTableSort(view.state.tr, 0, {
            column: 0,
            direction: TableSortDirection.Asc,
          })
        );
        expect(getBodyRowLabels()).toEqual(["Alpha", "Bravo", "Charlie"]);

        // Click Clear under the table -> original order is restored immediately.
        const clearAsc = view.dom.querySelector<HTMLButtonElement>(
          `.${EditorStyleHelper.tableFilterBar} button.clear`
        );
        expect(clearAsc).not.toBeNull();
        clearAsc?.click();

        expect(getBodyRowLabels()).toEqual(["Charlie", "Alpha", "Bravo"]);
        expect(tableFilterPluginKey.getState(view.state)?.localSort.size).toBe(
          0
        );

        // Sort descending by Name, then click Clear again.
        view.dispatch(
          setLocalTableSort(view.state.tr, 0, {
            column: 0,
            direction: TableSortDirection.Desc,
          })
        );
        expect(getBodyRowLabels()).toEqual(["Charlie", "Bravo", "Alpha"]);

        const clearDesc = view.dom.querySelector<HTMLButtonElement>(
          `.${EditorStyleHelper.tableFilterBar} button.clear`
        );
        expect(clearDesc).not.toBeNull();
        clearDesc?.click();

        expect(getBodyRowLabels()).toEqual(["Charlie", "Alpha", "Bravo"]);
        expect(
          view.dom.querySelector(`.${EditorStyleHelper.tableFilterBar}`)
        ).toBeNull();
      } finally {
        cleanup();
      }
    });

    it("clears both active filters and sort when clicking Clear under the table", () => {
      const { view, getBodyRowLabels, cleanup } = mountReadOnlyTable();

      try {
        let transaction = view.state.tr;
        transaction = setLocalTableFilters(transaction, 0, [
          {
            column: 0,
            operator: TableFilterOperator.IsNot,
            values: ["Bravo"],
          },
        ]);
        transaction = setLocalTableSort(transaction, 0, {
          column: 0,
          direction: TableSortDirection.Asc,
        });
        view.dispatch(transaction);

        expect(getBodyRowLabels()).toEqual(["Alpha", "Bravo", "Charlie"]);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableRowFiltered}`)
            .length
        ).toBe(1);

        const clearButton = view.dom.querySelector<HTMLButtonElement>(
          `.${EditorStyleHelper.tableFilterBar} button.clear`
        );
        expect(clearButton).not.toBeNull();
        clearButton?.click();

        expect(getBodyRowLabels()).toEqual(["Charlie", "Alpha", "Bravo"]);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableRowFiltered}`)
            .length
        ).toBe(0);
        expect(tableFilterPluginKey.getState(view.state)?.localSort.size).toBe(
          0
        );
      } finally {
        cleanup();
      }
    });
  }
);
