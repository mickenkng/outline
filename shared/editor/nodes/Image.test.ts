import { findNodes, parser, serializer } from "../../test/editor";
import { ImageSource } from "../lib/FileHelper";

const findImageNode = (doc: ReturnType<typeof parser.parse>) => {
  const imageNode = findNodes(doc?.toJSON(), "image")[0];
  if (!imageNode?.attrs) {
    throw new Error("Expected image node with attributes");
  }
  return { ...imageNode, attrs: imageNode.attrs };
};

describe("Image node source attribute round-trip", () => {
  it("preserves diagrams.net source through markdown serialize → parse", () => {
    const doc = parser.parse(
      `![](https://example.com/diagram.svg "source=${ImageSource.DiagramsNet}")`
    );
    const imageNode = findImageNode(doc);
    expect(imageNode).toBeDefined();
    expect(imageNode.attrs.source).toBe(ImageSource.DiagramsNet);
  });

  it("serializes source tag back into markdown", () => {
    const doc = parser.parse(
      `![](https://example.com/diagram.svg "source=${ImageSource.DiagramsNet}")`
    );
    const markdown = serializer.serialize(doc);
    expect(markdown).toContain(`source=${ImageSource.DiagramsNet}`);
  });

  it("round-trips a diagrams.net image without losing source", () => {
    const original = `![](https://example.com/diagram.svg "source=${ImageSource.DiagramsNet}")`;
    const doc1 = parser.parse(original);
    const md1 = serializer.serialize(doc1);
    const doc2 = parser.parse(md1);
    const imageNode = findImageNode(doc2);
    expect(imageNode.attrs.source).toBe(ImageSource.DiagramsNet);
  });

  it("preserves source alongside size and title", () => {
    const doc = parser.parse(
      `![](https://example.com/diagram.svg "source=${ImageSource.DiagramsNet} Caption =100x100")`
    );
    const imageNode = findImageNode(doc);
    expect(imageNode.attrs.source).toBe(ImageSource.DiagramsNet);
    expect(imageNode.attrs.width).toBe(100);
    expect(imageNode.attrs.height).toBe(100);
  });

  it("does not set source for regular images", () => {
    const doc = parser.parse(`![](https://example.com/photo.png)`);
    const imageNode = findImageNode(doc);
    expect(imageNode.attrs.source).toBeFalsy();
  });

  it("does not leak source token into title", () => {
    const doc = parser.parse(
      `![](https://example.com/diagram.svg "source=${ImageSource.DiagramsNet} My Caption")`
    );
    const imageNode = findImageNode(doc);
    expect(imageNode.attrs.source).toBe(ImageSource.DiagramsNet);
    expect(imageNode.attrs.title).not.toContain("source=");
  });

  it("preserves source-like text inside a caption", () => {
    const doc = parser.parse(
      `![](https://example.com/diagram.svg "Caption source=example")`
    );
    const imageNode = findImageNode(doc);
    expect(imageNode.attrs.source).toBeFalsy();
    expect(imageNode.attrs.title).toBe("Caption source=example");
  });
});

describe("Image node markdown escaping", () => {
  it("round-trips an alt with several newlines", () => {
    const doc = parser.parse("![a](https://x.com/a.png)");
    const image = doc.firstChild?.firstChild;
    if (!image) {
      throw new Error("Expected image node");
    }
    const edited = doc.type.create(null, [
      doc.firstChild.type.create(null, [
        image.type.create({ ...image.attrs, alt: "a\n\n\nb" }),
      ]),
    ]);
    const imageNode = findImageNode(parser.parse(serializer.serialize(edited)));
    expect(imageNode.attrs.alt).toBe("ab");
    expect(imageNode.attrs.src).toBe("https://x.com/a.png");
  });

  it("round-trips a title that contains quotes and a backslash", () => {
    const doc = parser.parse('![pic](https://x.com/a.png "placeholder")');
    const image = doc.firstChild?.firstChild;
    if (!image) {
      throw new Error("Expected image node");
    }
    const edited = doc.type.create(null, [
      doc.firstChild.type.create(null, [
        image.type.create({ ...image.attrs, title: 'say "hi" \\ ok' }),
      ]),
    ]);
    const imageNode = findImageNode(parser.parse(serializer.serialize(edited)));
    expect(imageNode.attrs.title).toBe('say "hi" \\ ok');
    expect(imageNode.attrs.alt).toBe("pic");
  });

  it("round-trips a title with markdown characters inside a table", () => {
    const doc = parser.parse(
      '| ![pic](https://x.com/a.png "a\\|b *c* `d`") | x |\n|---|---|\n| 1 | 2 |'
    );
    const markdown = serializer.serialize(doc);
    expect(markdown).toContain('"a\\|b');
    expect(findImageNode(parser.parse(markdown)).attrs.title).toBe(
      "a|b *c* `d`"
    );
  });
});

describe("Image node layoutClass round-trip", () => {
  it("round-trips block-left, block-right, left-50, and right-50 with dimensions", () => {
    for (const layoutClass of [
      "block-left",
      "block-right",
      "left-50",
      "right-50",
    ]) {
      const parsed = parser.parse(
        `![pic](https://example.com/a.png "${layoutClass} =300x200")`
      );
      const node = findImageNode(parsed);
      expect(node.attrs.layoutClass).toBe(layoutClass);
      expect(node.attrs.width).toBe(300);
      expect(node.attrs.height).toBe(200);

      const roundTripped = findImageNode(
        parser.parse(serializer.serialize(parsed))
      );
      expect(roundTripped.attrs.layoutClass).toBe(layoutClass);
      expect(roundTripped.attrs.width).toBe(300);
      expect(roundTripped.attrs.height).toBe(200);
    }
  });

  it("does not misparse ordinary words inside titles as layout classes", () => {
    const parsed = parser.parse(
      `![pic](https://example.com/a.png "copyright left hand")`
    );
    const node = findImageNode(parsed);
    expect(node.attrs.layoutClass).toBeFalsy();
    expect(node.attrs.title).toBe("copyright left hand");
  });
});

describe("Image node shadow attribute", () => {
  it("enables shadow by default and does not add a no-shadow token to markdown", () => {
    const parsed = parser.parse(`![pic](https://example.com/a.png)`);
    const node = findImageNode(parsed);
    expect(node.attrs.shadow).toBe(true);

    const markdown = serializer.serialize(parsed);
    expect(markdown).not.toContain("no-shadow");
  });

  it("round-trips shadow=false through markdown alongside layout and dimensions", () => {
    const parsed = parser.parse(
      `![pic](https://example.com/a.png "block-left no-shadow =300x200")`
    );
    const node = findImageNode(parsed);
    expect(node.attrs.shadow).toBe(false);
    expect(node.attrs.layoutClass).toBe("block-left");
    expect(node.attrs.width).toBe(300);
    expect(node.attrs.height).toBe(200);

    const markdown = serializer.serialize(parsed);
    expect(markdown).toContain("no-shadow");

    const reparsed = findImageNode(parser.parse(markdown));
    expect(reparsed.attrs.shadow).toBe(false);
    expect(reparsed.attrs.layoutClass).toBe("block-left");
    expect(reparsed.attrs.width).toBe(300);
    expect(reparsed.attrs.height).toBe(200);
  });

  it("toggles shadow via toggleImageShadow while preserving NodeSelection", async () => {
    const { EditorState, NodeSelection } = await import("prosemirror-state");
    const { schema } = await import("../../test/editor");
    const { default: Image } = await import("./Image");

    const imageExtension = new Image();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.nodes.image.create({
          src: "https://example.com/a.png",
          width: 300,
          height: 200,
        }),
      ]),
    ]);

    let state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 1),
    });

    const toggle = imageExtension.commands({
      type: schema.nodes.image,
    }).toggleImageShadow;

    expect(state.doc.nodeAt(1)?.attrs.shadow).toBe(true);

    const offHandled = toggle()(state, (tr) => {
      state = state.apply(tr);
    });
    expect(offHandled).toBe(true);
    expect(state.doc.nodeAt(1)?.attrs.shadow).toBe(false);
    expect(state.selection instanceof NodeSelection).toBe(true);
    expect(state.selection.from).toBe(1);

    const onHandled = toggle()(state, (tr) => {
      state = state.apply(tr);
    });
    expect(onHandled).toBe(true);
    expect(state.doc.nodeAt(1)?.attrs.shadow).toBe(true);
    expect(state.selection instanceof NodeSelection).toBe(true);
  });
});

describe.runIf(typeof document !== "undefined")(
  "Image node shadow DOM round-trip",
  () => {
    it("round-trips image-no-shadow through DOMSerializer and DOMParser", async () => {
      const { DOMParser, DOMSerializer } = await import("prosemirror-model");
      const { schema } = await import("../../test/editor");

      const doc = schema.nodes.doc.create(null, [
        schema.nodes.paragraph.create(null, [
          schema.nodes.image.create({
            src: "https://example.com/a.png",
            width: 300,
            height: 200,
            shadow: false,
          }),
        ]),
      ]);

      const fragment = DOMSerializer.fromSchema(schema).serializeFragment(
        doc.content
      );
      const container = document.createElement("div");
      container.appendChild(fragment);

      const imageDiv = container.querySelector(".image");
      expect(imageDiv?.classList.contains("image-no-shadow")).toBe(true);

      const reparsed = DOMParser.fromSchema(schema).parse(container);
      expect(reparsed.firstChild?.firstChild?.attrs.shadow).toBe(false);
    });
  }
);

describe.runIf(typeof document !== "undefined")(
  "Image node dragstart preview sizing",
  () => {
    it("uses a wrapper element sized to the rendered image dimensions instead of the raw <img>", async () => {
      const { default: Image } = await import("./Image");
      const { EditorStyleHelper } = await import("../styles/EditorStyleHelper");
      const imageExtension = new Image();
      const dragPlugin = imageExtension.plugins.find(
        (plugin) => !!plugin.props.handleDOMEvents?.dragstart
      );
      expect(dragPlugin).toBeDefined();

      const wrapper = document.createElement("span");
      wrapper.className = "component-image";
      const img = document.createElement("img");
      img.className = EditorStyleHelper.imageHandle;
      img.src = "https://example.com/large-photo.png";
      img.getBoundingClientRect = () =>
        ({
          left: 100,
          top: 200,
          width: 180,
          height: 120,
          right: 280,
          bottom: 320,
          x: 100,
          y: 200,
          toJSON: () => ({}),
        }) as DOMRect;
      wrapper.appendChild(img);
      document.body.appendChild(wrapper);

      let capturedElement: Element | undefined;
      let capturedX = -1;
      let capturedY = -1;

      const event = new Event("dragstart", { bubbles: true }) as DragEvent;
      Object.defineProperty(event, "target", { value: wrapper });
      Object.defineProperty(event, "clientX", { value: 150 });
      Object.defineProperty(event, "clientY", { value: 240 });
      Object.defineProperty(event, "dataTransfer", {
        value: {
          setDragImage: (el: Element, x: number, y: number) => {
            capturedElement = el;
            capturedX = x;
            capturedY = y;
          },
        },
      });

      const originalRaf = globalThis.requestAnimationFrame;
      let scheduledCleanup: FrameRequestCallback | undefined;
      globalThis.requestAnimationFrame = (cb) => {
        scheduledCleanup = cb;
        return 1;
      };

      try {
        dragPlugin?.props.handleDOMEvents?.dragstart?.call(
          dragPlugin,
          {} as never,
          event
        );

        expect(capturedElement).toBeInstanceOf(HTMLDivElement);
        expect(capturedElement).not.toBe(img);
        expect((capturedElement as HTMLElement).style.width).toBe("180px");
        expect((capturedElement as HTMLElement).style.height).toBe("120px");
        const clonedImg = capturedElement?.querySelector("img");
        expect(clonedImg?.style.width).toBe("180px");
        expect(clonedImg?.style.height).toBe("120px");
        expect(capturedX).toBe(50);
        expect(capturedY).toBe(40);
        expect(document.body.contains(capturedElement!)).toBe(true);

        scheduledCleanup?.(0);
        expect(document.body.contains(capturedElement!)).toBe(false);
      } finally {
        globalThis.requestAnimationFrame = originalRaf;
        wrapper.remove();
      }
    });
  }
);

describe.runIf(typeof document !== "undefined")(
  "Image node typing redirects to caption",
  () => {
    const createSelectedRowImageView = async (options?: {
      alt?: string;
      editable?: boolean;
      selectedIndex?: 0 | 1;
    }) => {
      const { EditorState, NodeSelection } = await import("prosemirror-state");
      const { EditorView } = await import("prosemirror-view");
      const { schema } = await import("../../test/editor");
      const { default: Image } = await import("./Image");
      const { EditorStyleHelper } = await import("../styles/EditorStyleHelper");

      const imageExtension = new Image();
      const doc = schema.nodes.doc.create(null, [
        schema.nodes.paragraph.create(null, [
          schema.nodes.image.create({
            src: "https://example.com/a.png",
            width: 300,
            height: 200,
            alt: options?.alt ?? null,
          }),
          schema.nodes.image.create({
            src: "https://example.com/b.png",
            width: 300,
            height: 200,
            alt: "Second image",
          }),
        ]),
      ]);

      const firstImageSize = doc.firstChild?.child(0).nodeSize ?? 1;
      const selectedPos =
        (options?.selectedIndex ?? 0) === 0 ? 1 : 1 + firstImageSize;
      const state = EditorState.create({
        doc,
        selection: NodeSelection.create(doc, selectedPos),
        plugins: imageExtension.plugins,
      });

      const host = document.createElement("div");
      document.body.appendChild(host);

      const view = new EditorView(host, {
        state,
        editable: () => options?.editable ?? true,
        nodeViews: {
          image: (node) => {
            const dom = document.createElement("span");
            dom.className = "component-image";
            const wrapper = document.createElement("div");
            wrapper.className = "image";
            const img = document.createElement("img");
            img.src = node.attrs.src;
            const caption = document.createElement("p");
            caption.className = EditorStyleHelper.imageCaption;
            caption.setAttribute("contenteditable", "true");
            caption.tabIndex = -1;
            caption.textContent = node.attrs.alt ?? "";
            wrapper.appendChild(img);
            wrapper.appendChild(caption);
            dom.appendChild(wrapper);
            return { dom };
          },
        },
      });

      const keyPlugin = imageExtension.plugins.find(
        (plugin) => !!plugin.props.handleKeyDown
      );

      return {
        view,
        keyPlugin,
        selectedPos,
        EditorStyleHelper,
        cleanup() {
          view.destroy();
          host.remove();
        },
      };
    };

    it("redirects printable typing on a selected row image into its caption without replacing the image or breaking the row", async () => {
      const { view, keyPlugin, selectedPos, EditorStyleHelper, cleanup } =
        await createSelectedRowImageView({ alt: "Fig" });

      try {
        const nodeDom = view.nodeDOM(selectedPos) as HTMLElement;
        const caption = nodeDom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.imageCaption}`
        );
        expect(caption).not.toBeNull();

        const keyEvent = new KeyboardEvent("keydown", {
          key: "1",
          bubbles: true,
          cancelable: true,
        });

        const handled = keyPlugin?.props.handleKeyDown?.call(
          keyPlugin,
          view,
          keyEvent
        );

        expect(handled).toBe(true);
        expect(keyEvent.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(caption);
        expect(caption?.textContent).toBe("Fig1");

        // Both images remain in the same paragraph row.
        expect(view.state.doc.childCount).toBe(1);
        expect(view.state.doc.firstChild?.childCount).toBe(2);
        expect(view.state.doc.firstChild?.child(0).type.name).toBe("image");
        expect(view.state.doc.firstChild?.child(1).type.name).toBe("image");
      } finally {
        cleanup();
      }
    });

    it("does not intercept shortcuts, Backspace, Delete, or navigation keys", async () => {
      const { view, keyPlugin, selectedPos, EditorStyleHelper, cleanup } =
        await createSelectedRowImageView();

      try {
        const nodeDom = view.nodeDOM(selectedPos) as HTMLElement;
        const caption = nodeDom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.imageCaption}`
        );

        for (const init of [
          { key: "Backspace" },
          { key: "Delete" },
          { key: "ArrowRight" },
          { key: "c", ctrlKey: true },
          { key: "v", metaKey: true },
        ]) {
          const event = new KeyboardEvent("keydown", {
            ...init,
            bubbles: true,
            cancelable: true,
          });
          const handled = keyPlugin?.props.handleKeyDown?.call(
            keyPlugin,
            view,
            event
          );
          expect(handled).toBe(false);
          expect(caption?.textContent).toBe("");
        }
      } finally {
        cleanup();
      }
    });

    it("redirects handleTextInput fallback into the caption when an image is selected", async () => {
      const { view, keyPlugin, selectedPos, EditorStyleHelper, cleanup } =
        await createSelectedRowImageView({ selectedIndex: 1 });

      try {
        const nodeDom = view.nodeDOM(selectedPos) as HTMLElement;
        const caption = nodeDom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.imageCaption}`
        );

        const handled = keyPlugin?.props.handleTextInput?.call(
          keyPlugin,
          view,
          selectedPos,
          selectedPos + 1,
          "!",
          () => view.state.tr
        );

        expect(handled).toBe(true);
        expect(document.activeElement).toBe(caption);
        expect(caption?.textContent).toBe("Second image!");
        expect(view.state.doc.firstChild?.childCount).toBe(2);
      } finally {
        cleanup();
      }
    });

    it("does not focus caption when editor is read-only", async () => {
      const { view, keyPlugin, selectedPos, EditorStyleHelper, cleanup } =
        await createSelectedRowImageView({ editable: false });

      try {
        const nodeDom = view.nodeDOM(selectedPos) as HTMLElement;
        const caption = nodeDom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.imageCaption}`
        );

        const event = new KeyboardEvent("keydown", {
          key: "a",
          bubbles: true,
          cancelable: true,
        });
        const handled = keyPlugin?.props.handleKeyDown?.call(
          keyPlugin,
          view,
          event
        );

        expect(handled).toBe(false);
        expect(caption?.textContent).toBe("");
      } finally {
        cleanup();
      }
    });
  }
);
