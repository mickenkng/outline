import { Plugin, PluginKey } from "prosemirror-state";
import { isInTable } from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";
import type { DefaultTheme } from "styled-components";
import {
  inlineTableClipboardStyles,
  normalizePastedTableHTML,
  resolveTableClipboardTheme,
} from "../lib/tableClipboard";

export const tableClipboardPluginKey = new PluginKey("table-clipboard");

/**
 * Intercepts copy and cut events whose serialized HTML contains a `<table>`
 * (including partial table selections wrapped in a table by ProseMirror) and
 * applies explicit inline styles (borders, cell/header backgrounds, text
 * colors, padding, column widths, alignment, and inner element styles) so the
 * table keeps its visual formatting when pasted into external applications.
 *
 * Also normalizes pasted table HTML to strip redundant header `font-weight`
 * on ProseMirror round-trips and promote the first row of headerless external
 * tables (e.g. Word, Excel, Google Sheets) to `<th>` when pasting outside an
 * existing table.
 *
 * Works in both edit and read-only (view) modes because ProseMirror invokes
 * `handleDOMEvents.copy` regardless of `view.editable`.
 */
export class TableClipboardPlugin extends Plugin {
  /**
   * Creates a new TableClipboardPlugin.
   *
   * @param getTheme returns the current editor theme, or undefined to use light.
   */
  public constructor(getTheme: () => Partial<DefaultTheme> | undefined) {
    const handleCopy = (view: EditorView, event: ClipboardEvent): boolean => {
      const { selection } = view.state;
      if (selection.empty || !event.clipboardData) {
        return false;
      }

      const { dom, text } = view.serializeForClipboard(selection.content());
      if (!dom.querySelector("table")) {
        return false;
      }

      inlineTableClipboardStyles(dom, resolveTableClipboardTheme(getTheme()));

      event.preventDefault();
      event.clipboardData.clearData();
      event.clipboardData.setData("text/html", dom.innerHTML);
      event.clipboardData.setData("text/plain", text);
      return true;
    };

    const handleCut = (view: EditorView, event: ClipboardEvent): boolean => {
      if (!handleCopy(view, event)) {
        return false;
      }

      if (view.editable) {
        view.dispatch(
          view.state.tr
            .deleteSelection()
            .scrollIntoView()
            .setMeta("uiEvent", "cut")
        );
      }

      return true;
    };

    super({
      key: tableClipboardPluginKey,
      props: {
        handleDOMEvents: {
          copy: handleCopy,
          cut: handleCut,
        },
        transformPastedHTML: (html, view) =>
          normalizePastedTableHTML(html, {
            promoteHeaderRow: !isInTable(view.state),
          }),
      },
    });
  }
}
