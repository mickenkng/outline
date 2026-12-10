import { splitBlock } from "prosemirror-commands";
import {
  EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
} from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";
import { DEFAULT_IMAGE_ROW_PAGE_WIDTH, IMAGE_ROW_GAP } from "../lib/imageRow";
import {
  multiplayerPluginKey,
  type MultiplayerOperations,
} from "../lib/multiplayer";
import Image from "../nodes/Image";
import SimpleImage from "../nodes/SimpleImage";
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
    const found = decos.find();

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
});
