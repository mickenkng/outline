import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { doc, table, td, th, tr } from "@shared/test/editor";
import type { Editor } from "../../../app/editor";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import TableHeader from "./TableHeader";
import TableRow from "./TableRow";

describe.runIf(typeof document !== "undefined")(
  "TableHeader and TableRow read-only transition",
  () => {
    const mountEditableTable = () => {
      const content = doc([
        table([tr([th("A"), th("B")]), tr([td("1"), td("2")])]),
      ]);

      const tableHeader = new TableHeader();
      const tableRow = new TableRow();
      const editorStub = { view: undefined as EditorView | undefined };
      tableHeader.bindEditor(editorStub as unknown as Editor);
      tableRow.bindEditor(editorStub as unknown as Editor);

      const host = document.createElement("div");
      document.body.appendChild(host);

      const view = new EditorView(host, {
        state: EditorState.create({
          doc: content,
          selection: TextSelection.create(content, 4),
          plugins: [...tableHeader.plugins, ...tableRow.plugins],
        }),
        editable: () => true,
      });
      editorStub.view = view;

      // Trigger decoration build now that editorStub.view is attached.
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 5))
      );

      return {
        view,
        cleanup: () => {
          view.destroy();
          host.remove();
        },
      };
    };

    it("removes column and row add/grip decorations immediately when switching to read-only", () => {
      const { view, cleanup } = mountEditableTable();
      try {
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableAddColumn}`)
            .length
        ).toBeGreaterThan(0);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableAddRow}`).length
        ).toBeGreaterThan(0);

        view.update({
          ...view.props,
          editable: () => false,
        });

        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableAddColumn}`)
            .length
        ).toBe(0);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableGripColumn}`)
            .length
        ).toBe(0);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableAddRow}`).length
        ).toBe(0);
        expect(
          view.dom.querySelectorAll(`.${EditorStyleHelper.tableGripRow}`).length
        ).toBe(0);
      } finally {
        cleanup();
      }
    });

    it("ignores mousedown on add-column and add-row controls when read-only", () => {
      const { view, cleanup } = mountEditableTable();
      try {
        const addCol = view.dom.querySelector(
          `.${EditorStyleHelper.tableAddColumn}`
        )!;
        const addRow = view.dom.querySelector(
          `.${EditorStyleHelper.tableAddRow}`
        )!;

        // Switch to read-only without dispatching a transaction.
        view.update({
          ...view.props,
          editable: () => false,
        });

        // Even if a stale add button element is still clicked, both plugin
        // handlers return false and no row/column is added.
        const initialDoc = view.state.doc.toString();
        const colEvent = new MouseEvent("mousedown", { bubbles: true });
        Object.defineProperty(colEvent, "target", { value: addCol });
        const rowEvent = new MouseEvent("mousedown", { bubbles: true });
        Object.defineProperty(rowEvent, "target", { value: addRow });

        for (const plugin of view.state.plugins) {
          const handler = plugin.props.handleDOMEvents?.mousedown;
          if (handler) {
            expect(handler.call(plugin, view, colEvent)).toBe(false);
            expect(handler.call(plugin, view, rowEvent)).toBe(false);
          }
        }

        expect(view.state.doc.toString()).toBe(initialDoc);
      } finally {
        cleanup();
      }
    });
  }
);
