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
