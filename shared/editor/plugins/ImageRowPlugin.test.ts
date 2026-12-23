import { splitBlock } from "prosemirror-commands";
import { history, undo } from "prosemirror-history";
import { Fragment, Slice } from "prosemirror-model";
import {
  EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
} from "prosemirror-state";
import { EditorView, type DecorationSet } from "prosemirror-view";
import { DEFAULT_IMAGE_ROW_PAGE_WIDTH, IMAGE_ROW_GAP } from "../lib/imageRow";
import {
  multiplayerPluginKey,
  type MultiplayerOperations,
} from "../lib/multiplayer";
import Image from "../nodes/Image";
import SimpleImage from "../nodes/SimpleImage";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { schema } from "../../test/editor";
import { imageRowPlugin } from "./ImageRowPlugin";

const createImage = (attrs: Record<string, unknown> = {}) =>
  schema.nodes.image.create({
    src: "/api/attachments.redirect?id=test",
    width: 1000,
    height: 500,
    ...attrs,
  });

describe("ImageRowPlugin", () => {
  it("decorates paragraphs with 2+ centered images with .image-row", () => {
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ width: 300, height: 150 }),
        schema.text(" "),
        createImage({ width: 300, height: 150 }),
      ]),
      schema.nodes.paragraph.create(null, [
        createImage({ width: 300, height: 150 }),
      ]),
    ]);
    const state = EditorState.create({ doc, plugins: [plugin] });
    const decos = plugin.props.decorations?.call(
      plugin,
      state
    ) as DecorationSet;
    const found = decos.find().filter((d) => {
      const cls = (d as unknown as { type?: { attrs?: { class?: string } } })
        .type?.attrs?.class;
      return cls === "image-row";
    });

    expect(found).toHaveLength(1);
    expect(found[0].from).toBe(0);
  });

  it("normalizes oversized centered images on local edits so summary width fits page width", () => {
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 1000, height: 500 }),
      ]),
    ]);
    let state = EditorState.create({ doc, plugins: [plugin] });

    // Insert a second oversized image right after the first centered image.
    const insertPos = 1 + state.doc.firstChild!.child(0).nodeSize;
    const tr = state.tr.insert(
      insertPos,
      createImage({ src: "/b.png", width: 1000, height: 800 })
    );
    state = state.apply(tr);

    const p = state.doc.firstChild!;
    const first = p.child(0);
    const second = p.child(1);

    expect(first.attrs.width + second.attrs.width + IMAGE_ROW_GAP).toBe(
      DEFAULT_IMAGE_ROW_PAGE_WIDTH
    );
    expect(first.attrs.width).toBe(354);
    expect(first.attrs.height).toBe(177);
    expect(second.attrs.width).toBe(354);
    expect(second.attrs.height).toBe(283);
  });

  it("does not mutate remote transactions", () => {
    const multiplayer: MultiplayerOperations = {
      isRemoteTransaction: (transaction) => !!transaction.getMeta("remote"),
      stopCapturing: () => {},
    };
    const facade = new Plugin({ key: multiplayerPluginKey, multiplayer });
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 1000, height: 500 }),
      ]),
    ]);
    let state = EditorState.create({ doc, plugins: [facade, plugin] });

    const insertPos = 1 + state.doc.firstChild!.child(0).nodeSize;
    const remoteTr = state.tr
      .insert(
        insertPos,
        createImage({ src: "/b.png", width: 1000, height: 500 })
      )
      .setMeta("remote", true);
    state = state.apply(remoteTr);

    const p = state.doc.firstChild!;
    expect(p.child(0).attrs.width).toBe(1000);
    expect(p.child(1).attrs.width).toBe(1000);
  });

  it("escapes a TextSelection trapped inside an image atom so Enter does not duplicate the last image", () => {
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 300, height: 150 }),
        createImage({ src: "/b.png", width: 300, height: 150 }),
      ]),
    ]);
    let state = EditorState.create({ doc, plugins: [plugin] });

    // Position 4 is inside the second image atom (img1: 1..3, img2: 3..5).
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 4))
    );

    // Plugin escapes cursor to pos 5 (after img2, inside paragraph).
    expect(state.selection.from).toBe(5);
    expect(state.selection.$from.parent.type.name).toBe("paragraph");

    // Pressing Enter (splitBlock) now creates an empty paragraph without duplicating img2.
    let nextState = state;
    splitBlock(state, (tr) => {
      nextState = state.apply(tr);
    });

    expect(nextState.doc.childCount).toBe(2);
    expect(nextState.doc.child(0).childCount).toBe(2);
    expect(nextState.doc.child(1).childCount).toBe(0);
  });

  it("handles SimpleImage Enter without duplicating when cursor is inside or on the last image", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 300, height: 150 }),
        createImage({ src: "/b.png", width: 300, height: 150 }),
        schema.text(" "),
      ]),
    ]);
    const enterCommand = new SimpleImage().keys().Enter;

    // Even without ImageRowPlugin, Enter inside the last image atom must not duplicate it.
    const trappedState = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 4),
    });
    let afterTrapped = trappedState;
    expect(
      enterCommand(trappedState, (tr) => {
        afterTrapped = trappedState.apply(tr);
      })
    ).toBe(true);
    expect(afterTrapped.doc.childCount).toBe(2);
    expect(afterTrapped.doc.child(0).child(0).attrs.src).toBe("/a.png");
    expect(afterTrapped.doc.child(0).child(1).attrs.src).toBe("/b.png");
    expect(afterTrapped.doc.child(1).childCount).toBe(0);

    // NodeSelection on the last image (even with trailing space) inserts an empty paragraph below.
    const lastSelected = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 3),
    });
    let afterLast = lastSelected;
    expect(
      enterCommand(lastSelected, (tr) => {
        afterLast = lastSelected.apply(tr);
      })
    ).toBe(true);
    expect(afterLast.doc.childCount).toBe(2);
    expect(afterLast.doc.child(1).childCount).toBe(0);

    // NodeSelection on the first image splits the row cleanly into two paragraphs.
    const firstSelected = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 1),
    });
    let afterFirst = firstSelected;
    expect(
      enterCommand(firstSelected, (tr) => {
        afterFirst = firstSelected.apply(tr);
      })
    ).toBe(true);
    expect(afterFirst.doc.childCount).toBe(2);
    expect(afterFirst.doc.child(0).childCount).toBe(1);
    expect(afterFirst.doc.child(0).child(0).attrs.src).toBe("/a.png");
    expect(afterFirst.doc.child(1).child(0).attrs.src).toBe("/b.png");
  });

  it("reorders images in a centered row via moveImageInRow preserving captions and selection", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({
          src: "/a.png",
          alt: "Caption A",
          width: 200,
          height: 100,
        }),
        schema.text(" "),
        createImage({
          src: "/b.png",
          alt: "Caption B",
          width: 220,
          height: 110,
        }),
        createImage({
          src: "/c.png",
          alt: "Caption C",
          width: 240,
          height: 120,
        }),
      ]),
    ]);

    const commands = new Image().commands({ type: schema.nodes.image });
    let state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 4), // Image B
    });

    // Move Image B left -> [B, A, C]
    expect(
      commands.moveImageInRow({ direction: -1 })(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);

    let rowParagraph = state.doc.firstChild!;
    expect(rowParagraph.childCount).toBe(3);
    expect(rowParagraph.child(0).attrs.src).toBe("/b.png");
    expect(rowParagraph.child(0).attrs.alt).toBe("Caption B");
    expect(rowParagraph.child(1).attrs.src).toBe("/a.png");
    expect(rowParagraph.child(1).attrs.alt).toBe("Caption A");
    expect(rowParagraph.child(2).attrs.src).toBe("/c.png");
    expect(rowParagraph.child(2).attrs.alt).toBe("Caption C");
    expect(state.selection).toBeInstanceOf(NodeSelection);
    expect((state.selection as NodeSelection).node.attrs.src).toBe("/b.png");

    // Moving left again from index 0 is rejected.
    expect(commands.moveImageInRow({ direction: -1 })(state)).toBe(false);

    // Move Image B right -> [A, B, C]
    expect(
      commands.moveImageInRow({ direction: 1 })(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);

    rowParagraph = state.doc.firstChild!;
    expect(rowParagraph.child(0).attrs.src).toBe("/a.png");
    expect(rowParagraph.child(1).attrs.src).toBe("/b.png");
    expect(rowParagraph.child(2).attrs.src).toBe("/c.png");
    expect((state.selection as NodeSelection).node.attrs.src).toBe("/b.png");
  });

  it("decorates left- and right-aligned Break text rows with alignment classes", () => {
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ width: 200, height: 100, layoutClass: "block-left" }),
        createImage({ width: 200, height: 100, layoutClass: "block-left" }),
      ]),
      schema.nodes.paragraph.create(null, [
        createImage({ width: 200, height: 100, layoutClass: "block-right" }),
        createImage({ width: 200, height: 100, layoutClass: "block-right" }),
      ]),
    ]);
    const state = EditorState.create({ doc, plugins: [plugin] });
    const decos = plugin.props.decorations?.call(
      plugin,
      state
    ) as DecorationSet;
    const found = decos.find().filter((d) => {
      const cls = (d as unknown as { type?: { attrs?: { class?: string } } })
        .type?.attrs?.class;
      return !!cls?.startsWith("image-row ");
    });

    expect(found).toHaveLength(2);
    expect(
      (found[0] as unknown as { type: { attrs: { class: string } } }).type.attrs
        .class
    ).toBe("image-row image-row-left");
    expect(
      (found[1] as unknown as { type: { attrs: { class: string } } }).type.attrs
        .class
    ).toBe("image-row image-row-right");
  });

  it("aligns an entire Break text row together and extracts an image when switched to Wrap text", () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 200, height: 100 }),
        createImage({ src: "/b.png", width: 200, height: 100 }),
        createImage({ src: "/c.png", width: 200, height: 100 }),
      ]),
    ]);
    const commands = new Image().commands({ type: schema.nodes.image });
    let state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 3), // Image B
    });

    // Align left in Break text mode aligns every image in the row to block-left.
    expect(
      commands.alignLeft()(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.firstChild!.child(0).attrs.layoutClass).toBe("block-left");
    expect(state.doc.firstChild!.child(1).attrs.layoutClass).toBe("block-left");
    expect(state.doc.firstChild!.child(2).attrs.layoutClass).toBe("block-left");

    // Align right in Break text mode aligns every image in the row to block-right.
    expect(
      commands.alignRight()(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.firstChild!.child(0).attrs.layoutClass).toBe(
      "block-right"
    );
    expect(state.doc.firstChild!.child(1).attrs.layoutClass).toBe(
      "block-right"
    );
    expect(state.doc.firstChild!.child(2).attrs.layoutClass).toBe(
      "block-right"
    );

    // Switching Image B to Wrap text extracts it into its own paragraph as right-50,
    // leaving [A, C] intact in the Break text row.
    expect(
      commands.setImageWrapText()(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.childCount).toBe(2);
    expect(state.doc.child(0).childCount).toBe(2);
    expect(state.doc.child(0).child(0).attrs.src).toBe("/a.png");
    expect(state.doc.child(0).child(1).attrs.src).toBe("/c.png");
    expect(state.doc.child(1).childCount).toBe(1);
    expect(state.doc.child(1).child(0).attrs.src).toBe("/b.png");
    expect(state.doc.child(1).child(0).attrs.layoutClass).toBe("right-50");

    // Align left while in Wrap text mode switches to left-50 (stays in Wrap text mode).
    expect(
      commands.alignLeft()(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.child(1).child(0).attrs.layoutClass).toBe("left-50");

    // Switching back to Break text preserves left alignment -> block-left.
    expect(
      commands.setImageBreakText()(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.child(1).child(0).attrs.layoutClass).toBe("block-left");
  });

  it("harmonizes mismatched alignments within a Break text row on local edits", () => {
    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({
          src: "/a.png",
          width: 250,
          height: 125,
          layoutClass: "block-left",
        }),
      ]),
    ]);
    let state = EditorState.create({ doc, plugins: [plugin] });

    const insertPos = 1 + state.doc.firstChild!.child(0).nodeSize;
    state = state.apply(
      state.tr.insert(
        insertPos,
        createImage({
          src: "/b.png",
          width: 250,
          height: 125,
          layoutClass: null,
        })
      )
    );

    expect(state.doc.firstChild!.child(0).attrs.layoutClass).toBe("block-left");
    expect(state.doc.firstChild!.child(1).attrs.layoutClass).toBe("block-left");
  });

  it("keeps row normalization undoable so a single Ctrl+Z reverts both the inserted image and sibling widths", () => {
    // Mirrors y-prosemirror's sync-plugin, which records the final `addToHistory`
    // meta from the last transaction applied in a dispatch batch.
    let lastAddToHistory = true;
    const syncSpyPlugin = new Plugin({
      state: {
        init: () => null,
        apply: (tr) => {
          lastAddToHistory = tr.getMeta("addToHistory") !== false;
          return null;
        },
      },
    });

    const plugin = imageRowPlugin();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 1000, height: 500 }),
      ]),
    ]);
    let state = EditorState.create({
      doc,
      plugins: [history(), syncSpyPlugin, plugin],
    });

    // Insert a second oversized image after the first.
    const insertPos = 1 + state.doc.firstChild!.child(0).nodeSize;
    state = state.apply(
      state.tr.insert(
        insertPos,
        createImage({ src: "/b.png", width: 1000, height: 800 })
      )
    );

    // Crucial for y-prosemirror: the appended normalization transaction must NOT
    // flip `addToHistory` to false.
    expect(lastAddToHistory).toBe(true);
    expect(state.doc.firstChild!.childCount).toBe(2);
    expect(state.doc.firstChild!.child(0).attrs.width).toBe(354);

    // Single Ctrl+Z reverts BOTH the new image AND the sibling's resized width.
    expect(
      undo(state, (tr) => {
        state = state.apply(tr);
      })
    ).toBe(true);
    expect(state.doc.firstChild!.childCount).toBe(1);
    expect(state.doc.firstChild!.child(0).attrs.src).toBe("/a.png");
    expect(state.doc.firstChild!.child(0).attrs.width).toBe(1000);
    expect(state.doc.firstChild!.child(0).attrs.height).toBe(500);
  });

  it("anchors the slot caret to the adjacent image node without adding .image-row to single images", () => {
    const plugin = imageRowPlugin();
    const rowDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 200, height: 100 }),
        createImage({ src: "/b.png", width: 200, height: 100 }),
      ]),
    ]);

    // Position 1 is before img A (1..3) -> anchors to img A on the left.
    const leadingState = EditorState.create({
      doc: rowDoc,
      selection: TextSelection.create(rowDoc, 1),
      plugins: [plugin],
    });
    const leadingSet = plugin.props.decorations?.call(
      plugin,
      leadingState
    ) as DecorationSet;
    const leadingDecos = leadingSet.find();
    const leadingCaret = leadingDecos.find(
      (d) =>
        (d as unknown as { type?: { attrs?: { class?: string } } }).type?.attrs
          ?.class === "image-row-caret-target"
    ) as unknown as {
      from: number;
      to: number;
      type: { attrs: { class: string; "data-caret-side": string } };
    };
    expect(leadingCaret).toBeDefined();
    expect(leadingCaret.from).toBe(1);
    expect(leadingCaret.to).toBe(3);
    expect(leadingCaret.type.attrs["data-caret-side"]).toBe("left");

    // Position 3 sits between img A (1..3) and img B (3..5) -> anchors to img A on the right.
    const betweenState = EditorState.create({
      doc: rowDoc,
      selection: TextSelection.create(rowDoc, 3),
      plugins: [plugin],
    });
    const betweenSet = plugin.props.decorations?.call(
      plugin,
      betweenState
    ) as DecorationSet;
    const betweenDecos = betweenSet.find();
    const betweenCaret = betweenDecos.find(
      (d) =>
        (d as unknown as { type?: { attrs?: { class?: string } } }).type?.attrs
          ?.class === "image-row-caret-target"
    ) as unknown as {
      from: number;
      to: number;
      type: { attrs: { class: string; "data-caret-side": string } };
    };
    expect(betweenCaret).toBeDefined();
    expect(betweenCaret.from).toBe(1);
    expect(betweenCaret.to).toBe(3);
    expect(betweenCaret.type.attrs["data-caret-side"]).toBe("right");

    // Single-image paragraph: clicking left/right must NOT turn <p> into a flex
    // `.image-row` (which would shift the image); only the image node gets the caret.
    const singleDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/only.png", width: 200, height: 100 }),
      ]),
    ]);
    const singleState = EditorState.create({
      doc: singleDoc,
      selection: TextSelection.create(singleDoc, 3),
      plugins: [plugin],
    });
    const singleSet = plugin.props.decorations?.call(
      plugin,
      singleState
    ) as DecorationSet;
    const singleDecos = singleSet.find();
    expect(singleDecos).toHaveLength(1);
    expect(singleDecos[0].from).toBe(1);
    expect(singleDecos[0].to).toBe(3);
    expect(
      (
        singleDecos[0] as unknown as {
          type: { attrs: { class: string; "data-caret-side": string } };
        }
      ).type.attrs
    ).toEqual({
      class: "image-row-caret-target",
      "data-caret-side": "right",
    });
  });

  describe.runIf(typeof document !== "undefined")(
    "paste and drag-and-drop in image rows",
    () => {
      const mountEditor = (
        initialDoc: ReturnType<typeof schema.nodes.doc.create>
      ) => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const plugin = imageRowPlugin();
        const view = new EditorView(host, {
          state: EditorState.create({
            doc: initialDoc,
            plugins: [history(), plugin],
          }),
        });
        return {
          view,
          plugin,
          cleanup: () => {
            view.destroy();
            host.remove();
          },
        };
      };

      it("pastes a copied image into any slot (before, between, after) with Ctrl+V and undoes in one step", () => {
        const initialDoc = schema.nodes.doc.create(null, [
          schema.nodes.paragraph.create(null, [
            createImage({
              src: "/a.png",
              width: 300,
              height: 150,
              layoutClass: "block-left",
            }),
            createImage({
              src: "/b.png",
              width: 300,
              height: 150,
              layoutClass: "block-left",
            }),
          ]),
        ]);
        const { view, plugin, cleanup } = mountEditor(initialDoc);
        try {
          // Place cursor between image A (1..3) and image B (3..5).
          view.dispatch(
            view.state.tr.setSelection(TextSelection.create(view.state.doc, 3))
          );

          const copiedSlice = new Slice(
            Fragment.from(
              schema.nodes.paragraph.create(null, [
                createImage({
                  src: "/c.png",
                  width: 600,
                  height: 300,
                  layoutClass: null,
                }),
              ])
            ),
            1,
            1
          );
          const pasteEvent = new Event("paste") as ClipboardEvent;
          const handled = plugin.props.handlePaste?.call(
            plugin,
            view,
            pasteEvent,
            copiedSlice
          );

          expect(handled).toBe(true);
          const row = view.state.doc.firstChild!;
          expect(row.childCount).toBe(3);
          expect(row.child(0).attrs.src).toBe("/a.png");
          expect(row.child(1).attrs.src).toBe("/c.png");
          expect(row.child(2).attrs.src).toBe("/b.png");
          // Inherited row layoutClass and normalized widths to fit page width.
          expect(row.child(1).attrs.layoutClass).toBe("block-left");
          expect(
            row.child(0).attrs.width +
              row.child(1).attrs.width +
              row.child(2).attrs.width +
              IMAGE_ROW_GAP * 2
          ).toBe(DEFAULT_IMAGE_ROW_PAGE_WIDTH);

          // Single Ctrl+Z reverts the paste and restores original widths.
          expect(undo(view.state, view.dispatch)).toBe(true);
          const revertedRow = view.state.doc.firstChild!;
          expect(revertedRow.childCount).toBe(2);
          expect(revertedRow.child(0).attrs.src).toBe("/a.png");
          expect(revertedRow.child(0).attrs.width).toBe(300);
          expect(revertedRow.child(1).attrs.src).toBe("/b.png");
          expect(revertedRow.child(1).attrs.width).toBe(300);
        } finally {
          cleanup();
        }
      });

      it("replaces a selected image in place when pasting a single copied image", () => {
        const initialDoc = schema.nodes.doc.create(null, [
          schema.nodes.paragraph.create(null, [
            createImage({
              src: "/a.png",
              width: 300,
              height: 150,
              layoutClass: "block-right",
            }),
            createImage({
              src: "/b.png",
              width: 300,
              height: 150,
              layoutClass: "block-right",
            }),
          ]),
        ]);
        const { view, plugin, cleanup } = mountEditor(initialDoc);
        try {
          // Select image A (NodeSelection at pos 1).
          view.dispatch(
            view.state.tr.setSelection(NodeSelection.create(view.state.doc, 1))
          );
          const copiedSlice = new Slice(
            Fragment.from(
              schema.nodes.paragraph.create(null, [
                createImage({
                  src: "/replacement.png",
                  width: 250,
                  height: 125,
                }),
              ])
            ),
            1,
            1
          );
          const handled = plugin.props.handlePaste?.call(
            plugin,
            view,
            new Event("paste") as ClipboardEvent,
            copiedSlice
          );

          expect(handled).toBe(true);
          const row = view.state.doc.firstChild!;
          expect(row.childCount).toBe(2);
          expect(row.child(0).attrs.src).toBe("/replacement.png");
          expect(row.child(0).attrs.layoutClass).toBe("block-right");
          expect(row.child(1).attrs.src).toBe("/b.png");
        } finally {
          cleanup();
        }
      });

      it("drops an existing image from another paragraph into the middle of a row and undoes in one step", () => {
        const initialDoc = schema.nodes.doc.create(null, [
          schema.nodes.paragraph.create(null, [
            createImage({
              src: "/a.png",
              width: 300,
              height: 150,
              layoutClass: "block-left",
            }),
            createImage({
              src: "/b.png",
              width: 300,
              height: 150,
              layoutClass: "block-left",
            }),
          ]),
          schema.nodes.paragraph.create(null, [
            createImage({ src: "/c.png", width: 500, height: 250 }),
          ]),
        ]);
        const { view, plugin, cleanup } = mountEditor(initialDoc);
        try {
          const rowParagraphEl = view.nodeDOM(0) as HTMLElement;
          const imgADom = view.nodeDOM(1) as HTMLElement;
          const imgBDom = view.nodeDOM(3) as HTMLElement;

          // Mock bounding rects so image A is x=0..200 and image B is x=212..412, y=100..200.
          imgADom.getBoundingClientRect = () =>
            ({
              left: 0,
              right: 200,
              top: 100,
              bottom: 200,
              width: 200,
              height: 100,
            }) as DOMRect;
          imgBDom.getBoundingClientRect = () =>
            ({
              left: 212,
              right: 412,
              top: 100,
              bottom: 200,
              width: 200,
              height: 100,
            }) as DOMRect;

          // Paragraph 1 starts at pos 6; image C is at pos 7.
          const sourceSel = NodeSelection.create(view.state.doc, 7);
          const slice = sourceSel.content();
          view.dragging = {
            slice,
            move: true,
            node: sourceSel,
          } as typeof view.dragging;

          // Drop onto the gap between image A and image B (clientX=206, clientY=150).
          const dropEvent = new MouseEvent("drop", {
            clientX: 206,
            clientY: 150,
          }) as DragEvent;
          Object.defineProperty(dropEvent, "target", { value: rowParagraphEl });

          const handled = plugin.props.handleDrop?.call(
            plugin,
            view,
            dropEvent,
            slice,
            true
          );

          expect(handled).toBe(true);
          // Empty source paragraph removed; image C inserted at slot 1 between A and B.
          expect(view.state.doc.childCount).toBe(1);
          const row = view.state.doc.firstChild!;
          expect(row.childCount).toBe(3);
          expect(row.child(0).attrs.src).toBe("/a.png");
          expect(row.child(1).attrs.src).toBe("/c.png");
          expect(row.child(1).attrs.layoutClass).toBe("block-left");
          expect(row.child(2).attrs.src).toBe("/b.png");
          expect(
            row.child(0).attrs.width +
              row.child(1).attrs.width +
              row.child(2).attrs.width +
              IMAGE_ROW_GAP * 2
          ).toBe(DEFAULT_IMAGE_ROW_PAGE_WIDTH);

          // Single Ctrl+Z restores both paragraphs and original image widths.
          expect(undo(view.state, view.dispatch)).toBe(true);
          expect(view.state.doc.childCount).toBe(2);
          expect(view.state.doc.child(0).childCount).toBe(2);
          expect(view.state.doc.child(0).child(0).attrs.width).toBe(300);
          expect(view.state.doc.child(1).child(0).attrs.src).toBe("/c.png");
          expect(view.state.doc.child(1).child(0).attrs.width).toBe(500);
        } finally {
          cleanup();
        }
      });

      it("ignores drops targeted at an image caption", () => {
        const initialDoc = schema.nodes.doc.create(null, [
          schema.nodes.paragraph.create(null, [
            createImage({ src: "/a.png", width: 300, height: 150 }),
          ]),
          schema.nodes.paragraph.create(null, [
            createImage({ src: "/b.png", width: 300, height: 150 }),
          ]),
        ]);
        const { view, plugin, cleanup } = mountEditor(initialDoc);
        try {
          const caption = document.createElement("p");
          caption.className = EditorStyleHelper.imageCaption;
          view.dom.appendChild(caption);

          const sourceSel = NodeSelection.create(view.state.doc, 5);
          const slice = sourceSel.content();
          view.dragging = {
            slice,
            move: true,
            node: sourceSel,
          } as typeof view.dragging;

          const dropEvent = new MouseEvent("drop", {
            clientX: 100,
            clientY: 150,
          }) as DragEvent;
          Object.defineProperty(dropEvent, "target", { value: caption });

          const handled = plugin.props.handleDrop?.call(
            plugin,
            view,
            dropEvent,
            slice,
            true
          );

          expect(handled).toBe(true);
          expect(view.state.doc.childCount).toBe(2);
        } finally {
          cleanup();
        }
      });
    }
  );
});
