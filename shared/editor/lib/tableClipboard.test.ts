import { AllSelection, EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { buildDarkTheme, light } from "../../styles/theme";
import { doc, p, schema, table, td, th, tr } from "@shared/test/editor";
import { TableClipboardPlugin } from "../plugins/TableClipboardPlugin";
import { TableFilterPlugin } from "../plugins/TableFilterPlugin";
import { getCellAttrs } from "./table";
import {
  compositeOver,
  inlineTableClipboardStyles,
  normalizePastedTableHTML,
  resolveTableClipboardTheme,
} from "./tableClipboard";
import { isTableFilterable } from "./tableFilter";

const dark = buildDarkTheme({});

describe("compositeOver", () => {
  it("normalizes opaque hex colors to 6-digit lowercase", () => {
    expect(compositeOver("#FFF", "#000000")).toBe("#ffffff");
    expect(compositeOver("#000", "#ffffff")).toBe("#000000");
    expect(compositeOver("#DAE1E9", "#ffffff")).toBe("#dae1e9");
  });

  it("alpha-composites 8-digit hex and rgba colors over a backdrop", () => {
    expect(compositeOver("#fdea9bb3", "#ffffff")).toBe("#fef0b9");
    expect(compositeOver("#fdea9bb3", "#111319")).toBe("#b6a974");
    expect(compositeOver("rgba(0, 0, 0, 0.5)", "#ffffff")).toBe("#808080");
  });

  it("returns the backdrop when the foreground cannot be parsed", () => {
    expect(compositeOver("not-a-color", "#ffffff")).toBe("#ffffff");
  });
});

describe("resolveTableClipboardTheme", () => {
  it("resolves solid colors for light and dark themes", () => {
    const lightTheme = resolveTableClipboardTheme(light);
    expect(lightTheme.background).toBe("#ffffff");
    expect(lightTheme.border).toBe("#dae1e9");
    expect(lightTheme.headerBackground).toMatch(/^#[0-9a-f]{6}$/);
    expect(lightTheme.headerBackground).not.toBe("#ffffff");
    expect(lightTheme.text).toBe("#111319");

    const darkTheme = resolveTableClipboardTheme(dark);
    expect(darkTheme.background).toBe("#181b24");
    expect(darkTheme.border).toBe("#4f5d70");
    expect(darkTheme.headerBackground).toBe("#2a2f3e");
    expect(darkTheme.text).toBe("#e6e6e6");
  });
});

describe.runIf(typeof document !== "undefined")(
  "inlineTableClipboardStyles",
  () => {
    const buildContainer = (html: string) => {
      const container = document.createElement("div");
      container.innerHTML = html;
      return container;
    };

    it("leaves containers without tables unchanged", () => {
      const container = buildContainer("<p>Hello <strong>world</strong></p>");
      const before = container.innerHTML;
      inlineTableClipboardStyles(container, resolveTableClipboardTheme(light));
      expect(container.innerHTML).toBe(before);
    });

    it("inlines table borders, header shading, and cell backgrounds", () => {
      const theme = resolveTableClipboardTheme(light);
      const container = buildContainer(
        `<div class="table-wrapper" data-pm-slice="0 0 []">
          <table>
            <tbody>
              <tr>
                <th><p>Header</p></th>
                <th style="text-align: center;"><p>Centered</p></th>
              </tr>
              <tr>
                <td><p>Plain</p></td>
                <td data-bgcolor="#fdea9bb3" style="--cell-bg-color: #fdea9bb3; --cell-text-color: #000;"><p>Colored</p></td>
              </tr>
            </tbody>
          </table>
        </div>`
      );

      inlineTableClipboardStyles(container, theme);

      const wrapper = container.querySelector(".table-wrapper");
      expect(wrapper?.getAttribute("data-pm-slice")).toBe("0 0 []");

      const tableEl = container.querySelector("table")!;
      expect(tableEl.getAttribute("border")).toBe("1");
      expect(tableEl.getAttribute("cellspacing")).toBe("0");
      expect(tableEl.style.borderCollapse).toBe("collapse");
      expect(tableEl.style.width).toBe("100%");

      const [th1, th2] = Array.from(container.querySelectorAll("th"));
      expect(th1.getAttribute("bgcolor")).toBe(theme.headerBackground);
      expect(th1.getAttribute("data-bgcolor")).toBe("");
      expect(th1.style.fontWeight).toBe("600");
      expect(th1.style.padding).toBe("4px 8px");
      expect(th2.getAttribute("align")).toBe("center");
      expect(th2.style.textAlign).toBe("center");

      const [tdPlain, tdColored] = Array.from(container.querySelectorAll("td"));
      expect(tdPlain.getAttribute("bgcolor")).toBe("#ffffff");
      expect(tdPlain.getAttribute("data-bgcolor")).toBe("");
      expect(tdPlain.style.fontWeight).toBe("normal");

      expect(tdColored.getAttribute("data-bgcolor")).toBe("#fdea9bb3");
      expect(tdColored.getAttribute("bgcolor")).toBe("#faeed1");
      expect(tdColored.style.getPropertyValue("--cell-bg-color")).toBe("");
      expect(tdColored.style.getPropertyValue("--cell-text-color")).toBe("");
    });

    it("applies explicit column widths from data-colwidth and skips 100% table width", () => {
      const container = buildContainer(
        `<table><tbody><tr>
          <td data-colwidth="120"><p>A</p></td>
          <td colspan="2" data-colwidth="60,200"><p>B</p></td>
        </tr></tbody></table>`
      );

      inlineTableClipboardStyles(container, resolveTableClipboardTheme(light));

      const tableEl = container.querySelector("table")!;
      expect(tableEl.style.width).toBe("");

      const [cellA, cellB] = Array.from(container.querySelectorAll("td"));
      expect(cellA.style.width).toBe("120px");
      expect(cellB.style.width).toBe("260px");
    });

    it("styles paragraphs, highlights, text colors, inline code, and links inside cells", () => {
      const theme = resolveTableClipboardTheme(light);
      const container = buildContainer(
        `<table><tbody><tr>
          <td>
            <p>First</p>
            <p>Second <mark data-color="yellow" style="background-color: var(--highlight-yellow, #FCDE94);">hi</mark> <span data-text-color="blue" style="color: var(--text-color-blue, #0060A6);">blue</span></p>
            <p><code class="inline">foo()</code> <a href="https://example.com">link</a></p>
          </td>
          <td data-bgcolor="#111319">
            <p><a href="https://example.com">dark link</a></p>
          </td>
        </tr></tbody></table>`
      );

      inlineTableClipboardStyles(container, theme);

      const paragraphs =
        container.querySelectorAll<HTMLParagraphElement>("td:first-child p");
      expect(paragraphs[0].getAttribute("style")).toContain("margin: 0");
      expect(paragraphs[1].style.marginTop).toBe("4px");

      const mark = container.querySelector("mark")!;
      expect(mark.style.backgroundColor).toBe("rgb(252, 222, 148)");

      const coloredSpan = container.querySelector<HTMLSpanElement>(
        "span[data-text-color]"
      )!;
      expect(coloredSpan.style.color).toBe("rgb(0, 96, 166)");

      const code = container.querySelector("code")!;
      expect(code.style.fontFamily).toBeTruthy();
      expect(code.style.backgroundColor).toBeTruthy();

      const darkLink =
        container.querySelector<HTMLAnchorElement>("td:nth-child(2) a")!;
      expect(darkLink.style.color).toBe("rgb(255, 255, 255)");
    });

    it("round-trips cleanly through getCellAttrs without turning default dark/header colors into marks", () => {
      const container = buildContainer(
        `<table><tbody>
          <tr><th><p>H</p></th></tr>
          <tr><td><p>Plain</p></td></tr>
          <tr><td data-bgcolor="yellow"><p>Colored</p></td></tr>
        </tbody></table>`
      );

      inlineTableClipboardStyles(container, resolveTableClipboardTheme(dark));

      const thEl = container.querySelector("th")!;
      const tdPlain = container.querySelector("td")!;
      const tdColored = container.querySelectorAll("td")[1];

      expect(tdColored.getAttribute("bgcolor")).toBe("#352a0e");
      expect(getCellAttrs(thEl).marks).toBeUndefined();
      expect(getCellAttrs(tdPlain).marks).toBeUndefined();
      expect(getCellAttrs(tdColored).marks).toEqual([
        { type: "background", attrs: { color: "yellow" } },
      ]);
    });
  }
);

describe.runIf(typeof document !== "undefined")("TableClipboardPlugin", () => {
  const createClipboardEvent = (type: "copy" | "cut") => {
    const store = new Map<string, string>();
    const clipboardData = {
      clearData: () => store.clear(),
      setData: (format: string, data: string) => {
        store.set(format, data);
      },
      getData: (format: string) => store.get(format) ?? "",
    };
    const event = new Event(type, { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    return { event, store };
  };

  const mountView = (editable: boolean, useTable: boolean) => {
    const content = useTable
      ? doc([
          table([
            tr([th("Name"), th("Value")]),
            tr([
              td("Alpha"),
              schema.nodes.td.create(
                {
                  marks: [{ type: "background", attrs: { color: "yellow" } }],
                },
                p("Beta")
              ),
            ]),
          ]),
        ])
      : doc([p("Just plain text")]);

    const state = EditorState.create({
      doc: content,
      selection: useTable
        ? new AllSelection(content)
        : TextSelection.create(content, 1, 5),
      plugins: [new TableClipboardPlugin(() => light)],
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView(host, {
      state,
      editable: () => editable,
    });

    return {
      view,
      cleanup: () => {
        view.destroy();
        host.remove();
      },
    };
  };

  it("copies inline-styled table HTML in both edit and read-only modes", () => {
    for (const editable of [true, false]) {
      const { view, cleanup } = mountView(editable, true);
      try {
        const { event, store } = createClipboardEvent("copy");
        view.dom.dispatchEvent(event);

        const html = store.get("text/html") ?? "";
        expect(html).toContain('border="1"');
        expect(html).toContain("border-collapse: collapse");
        expect(html).toContain('bgcolor="#faeed1"');
        expect(html).toContain('data-bgcolor="yellow"');
        expect(store.get("text/plain")).toBeTruthy();
      } finally {
        cleanup();
      }
    }
  });

  it("does not intercept non-table copies", () => {
    const { view, cleanup } = mountView(true, false);
    try {
      const { event, store } = createClipboardEvent("copy");
      view.dom.dispatchEvent(event);

      const html = store.get("text/html") ?? "";
      expect(html).not.toContain('border="1"');
    } finally {
      cleanup();
    }
  });

  it("deletes selection when cutting a table in edit mode", () => {
    const { view, cleanup } = mountView(true, true);
    try {
      const { event, store } = createClipboardEvent("cut");
      view.dom.dispatchEvent(event);

      expect(store.get("text/html")).toContain("border-collapse: collapse");
      expect(view.state.doc.textContent).toBe("");
    } finally {
      cleanup();
    }
  });

  it("strips header font-weight on Outline round-trip and promotes headers on external paste", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView(host, {
      state: EditorState.create({
        doc: doc([p("")]),
        plugins: [
          new TableClipboardPlugin(() => light),
          new TableFilterPlugin(),
        ],
      }),
    });

    try {
      const dispatchPaste = (html: string, text: string) => {
        const event = new Event("paste", {
          cancelable: true,
        }) as ClipboardEvent;
        Object.defineProperty(event, "clipboardData", {
          value: {
            getData: (fmt: string) =>
              fmt === "text/html" ? html : fmt === "text/plain" ? text : "",
            types: ["text/html", "text/plain"],
          },
        });
        view.dom.dispatchEvent(event);
      };

      // External headerless table (Word/Excel/Google Sheets) with merged cell.
      dispatchPaste(
        `<html><head><style>.xl65{background:#f6f8fa;}</style></head><body><table><tbody><tr><td class="xl65">Name</td><td>Value</td></tr><tr><td rowspan="2">A</td><td>1</td></tr><tr><td>2</td></tr></tbody></table></body></html>`,
        "Name\tValue\nA\t1\n\t2"
      );

      const pasted = view.state.doc.firstChild!;
      expect(pasted.type.name).toBe("table");
      expect(pasted.firstChild!.firstChild!.type.name).toBe("th");
      expect(isTableFilterable(pasted)).toBe(true);
      expect(view.dom.querySelectorAll(".table-filter-button").length).toBe(2);

      // Copy back and verify Outline round-trip does not wrap header in <strong>.
      const { view: srcView, cleanup: srcCleanup } = mountView(true, true);
      try {
        const { event: copyEvent, store } = createClipboardEvent("copy");
        srcView.dom.dispatchEvent(copyEvent);
        const copiedHtml = store.get("text/html") ?? "";

        view.dispatch(
          view.state.tr.setSelection(new AllSelection(view.state.doc))
        );
        dispatchPaste(copiedHtml, store.get("text/plain") ?? "");

        const roundTripped = view.state.doc.firstChild!;
        expect(roundTripped.firstChild!.firstChild!.toString()).toBe(
          'th(paragraph("Name"))'
        );
      } finally {
        srcCleanup();
      }
    } finally {
      view.destroy();
      host.remove();
    }
  });
});

describe.runIf(typeof document !== "undefined")(
  "normalizePastedTableHTML",
  () => {
    it("promotes row 0 td cells to th for headerless external tables", () => {
      const html =
        '<table><tbody><tr><td data-bgcolor="#f6f8fa">A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>';
      const result = normalizePastedTableHTML(html, { promoteHeaderRow: true });
      expect(result).toContain('<th data-bgcolor="#f6f8fa">A</th>');
      expect(result).toContain("<th>B</th>");
      expect(result).toContain("<td>1</td>");
    });

    it("preserves head style tags when promoting external Excel/Word tables", () => {
      const html =
        '<html><head><style>.xl1{background:#ff0;}</style></head><body><table><tr><td class="xl1">A</td></tr><tr><td>1</td></tr></table></body></html>';
      const result = normalizePastedTableHTML(html, { promoteHeaderRow: true });
      expect(result).toContain("<style>.xl1{background:#ff0;}</style>");
      expect(result).toContain('<th class="xl1">A</th>');
    });

    it("does not promote when promoteHeaderRow is false, single-row, or already has th", () => {
      const twoRows = "<table><tr><td>A</td></tr><tr><td>1</td></tr></table>";
      expect(
        normalizePastedTableHTML(twoRows, { promoteHeaderRow: false })
      ).toBe(twoRows);

      const singleRow = "<table><tr><td>A</td><td>B</td></tr></table>";
      expect(
        normalizePastedTableHTML(singleRow, { promoteHeaderRow: true })
      ).toBe(singleRow);

      const withHeader =
        "<table><tr><th>A</th></tr><tr><td>1</td></tr></table>";
      expect(
        normalizePastedTableHTML(withHeader, { promoteHeaderRow: true })
      ).toBe(withHeader);
    });

    it("does not promote headerless ProseMirror slices and strips th font-weight", () => {
      const pmHeaderless =
        '<div data-pm-slice="0 0 []"><table><tr><td>A</td></tr><tr><td>1</td></tr></table></div>';
      expect(
        normalizePastedTableHTML(pmHeaderless, { promoteHeaderRow: true })
      ).toBe(pmHeaderless);

      const pmWithHeader =
        '<div data-pm-slice="0 0 []"><table><tr><th style="font-weight: 600; color: red;">A</th></tr></table></div>';
      const result = normalizePastedTableHTML(pmWithHeader, {
        promoteHeaderRow: true,
      });
      expect(result).not.toContain("font-weight");
      expect(result).toContain("color: red");
    });
  }
);
