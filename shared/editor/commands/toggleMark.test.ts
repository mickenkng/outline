import { AllSelection, EditorState } from "prosemirror-state";
import { schema } from "../../test/editor";
import { imageRowPlugin } from "../plugins/ImageRowPlugin";
import { toggleMark } from "./toggleMark";

const createImage = (attrs: Record<string, unknown> = {}) =>
  schema.nodes.image.create({
    src: "/api/attachments.redirect?id=test",
    ...attrs,
  });

describe("toggleMark", () => {
  it("applies text_color across AllSelection without marking image nodes or touching image rows", () => {
    const initialDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [schema.text("Before")]),
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/a.png", width: 200, height: 100 }),
        createImage({ src: "/b.png", width: 200, height: 100 }),
      ]),
      schema.nodes.paragraph.create(null, [schema.text("After")]),
    ]);

    const plugin = imageRowPlugin();
    let state = EditorState.create({
      doc: initialDoc,
      selection: new AllSelection(initialDoc),
      plugins: [plugin],
    });
    const originalImageRow = state.doc.child(1);

    const applied = toggleMark(schema.marks.text_color, { color: "red" })(
      state,
      (tr) => {
        state = state.apply(tr);
      }
    );

    expect(applied).toBe(true);
    // Text paragraphs receive the red text_color mark.
    expect(state.doc.child(0).firstChild?.marks).toHaveLength(1);
    expect(state.doc.child(0).firstChild?.marks[0].attrs.color).toBe("red");
    expect(state.doc.child(2).firstChild?.marks).toHaveLength(1);
    expect(state.doc.child(2).firstChild?.marks[0].attrs.color).toBe("red");

    // Image row paragraph and its images are completely untouched (no marks,
    // no width changes, exact same node reference).
    expect(state.doc.child(1)).toBe(originalImageRow);
    expect(state.doc.child(1).child(0).marks).toEqual([]);
    expect(state.doc.child(1).child(1).marks).toEqual([]);
    expect(state.doc.child(1).child(0).attrs.width).toBe(200);
    expect(state.doc.child(1).child(1).attrs.width).toBe(200);

    // Switching to another color updates text only and keeps images clean.
    const switched = toggleMark(schema.marks.text_color, { color: "blue" })(
      state,
      (tr) => {
        state = state.apply(tr);
      }
    );
    expect(switched).toBe(true);
    expect(state.doc.child(0).firstChild?.marks[0].attrs.color).toBe("blue");
    expect(state.doc.child(2).firstChild?.marks[0].attrs.color).toBe("blue");
    expect(state.doc.child(1)).toBe(originalImageRow);

    // Toggling the same color off removes the mark from text.
    const removed = toggleMark(schema.marks.text_color, { color: "blue" })(
      state,
      (tr) => {
        state = state.apply(tr);
      }
    );
    expect(removed).toBe(true);
    expect(state.doc.child(0).firstChild?.marks).toEqual([]);
    expect(state.doc.child(2).firstChild?.marks).toEqual([]);
    expect(state.doc.child(1)).toBe(originalImageRow);
  });

  it("does not enlarge untouched unsized image rows when changing text color elsewhere", () => {
    const initialDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [schema.text("Some text")]),
      schema.nodes.paragraph.create(null, [
        createImage({ src: "/small-a.png" }),
        createImage({ src: "/small-b.png" }),
      ]),
    ]);

    const plugin = imageRowPlugin();
    let state = EditorState.create({
      doc: initialDoc,
      selection: new AllSelection(initialDoc),
      plugins: [plugin],
    });

    toggleMark(schema.marks.text_color, { color: "red" })(state, (tr) => {
      state = state.apply(tr);
    });

    expect(state.doc.child(0).firstChild?.marks[0].attrs.color).toBe("red");
    // Unsized images in the untouched row must keep `width: undefined` and NOT
    // be enlarged to `fairShare`.
    expect(state.doc.child(1).child(0).attrs.width).toBeUndefined();
    expect(state.doc.child(1).child(1).attrs.width).toBeUndefined();
    expect(state.doc.child(1).child(0).marks).toEqual([]);
    expect(state.doc.child(1).child(1).marks).toEqual([]);
  });

  it("skips inline images mixed with text inside the same paragraph", () => {
    const initialDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text("Hello "),
        createImage({ src: "/icon.png", width: 32, height: 32 }),
        schema.text(" world"),
      ]),
    ]);

    let state = EditorState.create({
      doc: initialDoc,
      selection: new AllSelection(initialDoc),
    });

    toggleMark(schema.marks.text_color, { color: "green" })(state, (tr) => {
      state = state.apply(tr);
    });

    const p = state.doc.child(0);
    expect(p.child(0).marks[0].attrs.color).toBe("green");
    expect(p.child(1).marks).toEqual([]);
    expect(p.child(2).marks[0].attrs.color).toBe("green");
  });
});
