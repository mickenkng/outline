import { schema } from "../../test/editor";
import {
  fitRowImageWidths,
  getCenteredImageRow,
  getMaxRowImageWidth,
  IMAGE_ROW_GAP,
  isCenteredImage,
  MIN_ROW_IMAGE_WIDTH,
} from "./imageRow";

const img = (attrs: Record<string, unknown> = {}) =>
  schema.nodes.image.create({
    src: "/api/attachments.redirect?id=test",
    width: 400,
    height: 200,
    ...attrs,
  });

describe("imageRow", () => {
  describe("isCenteredImage", () => {
    it("returns true for default centered images", () => {
      expect(isCenteredImage(img())).toBe(true);
    });

    it("returns false for floated, full-width, and inline icon images", () => {
      expect(isCenteredImage(img({ layoutClass: "left-50" }))).toBe(false);
      expect(isCenteredImage(img({ layoutClass: "right-50" }))).toBe(false);
      expect(isCenteredImage(img({ layoutClass: "full-width" }))).toBe(false);
      expect(isCenteredImage(img({ width: 32, height: 32 }))).toBe(false);
    });
  });

  describe("getCenteredImageRow", () => {
    it("returns items for 2+ centered images with optional whitespace between them", () => {
      const p = schema.nodes.paragraph.create(null, [
        img({ src: "/a.png" }),
        schema.text(" "),
        img({ src: "/b.png" }),
      ]);
      const row = getCenteredImageRow(p, 0);
      expect(row).toHaveLength(2);
      expect(row?.[0].pos).toBe(1);
      expect(row?.[1].pos).toBe(4);
    });

    it("returns null for a single centered image or paragraphs with text", () => {
      const single = schema.nodes.paragraph.create(null, [img()]);
      expect(getCenteredImageRow(single, 0)).toBeNull();

      const withText = schema.nodes.paragraph.create(null, [
        img(),
        schema.text("hello"),
        img(),
      ]);
      expect(getCenteredImageRow(withText, 0)).toBeNull();
    });
  });

  describe("getMaxRowImageWidth", () => {
    it("leaves space for gaps and sibling minimum widths", () => {
      expect(getMaxRowImageWidth(2, 720)).toBe(
        720 - IMAGE_ROW_GAP - MIN_ROW_IMAGE_WIDTH
      );
      expect(getMaxRowImageWidth(3, 720)).toBe(
        720 - IMAGE_ROW_GAP * 2 - MIN_ROW_IMAGE_WIDTH * 2
      );
    });
  });

  describe("fitRowImageWidths", () => {
    it("scales two oversized images equally to fit page width", () => {
      const result = fitRowImageWidths(
        [
          { width: 1200, height: 600 },
          { width: 1200, height: 900 },
        ],
        720
      );

      expect(result).toEqual([
        { width: 354, height: 177 },
        { width: 354, height: 266 },
      ]);
      expect(result![0].width + result![1].width + IMAGE_ROW_GAP).toBe(720);
    });

    it("scales three oversized images equally to fit page width", () => {
      const result = fitRowImageWidths(
        [
          { width: 1000, height: 500 },
          { width: 1000, height: 500 },
          { width: 1000, height: 500 },
        ],
        720
      );

      expect(result).toEqual([
        { width: 232, height: 116 },
        { width: 232, height: 116 },
        { width: 232, height: 116 },
      ]);
      expect(
        result!.reduce((sum, item) => sum + item.width, 0) + IMAGE_ROW_GAP * 2
      ).toBe(720);
    });

    it("returns null when images already fit within page width", () => {
      const result = fitRowImageWidths(
        [
          { width: 200, height: 100 },
          { width: 250, height: 125 },
        ],
        720
      );
      expect(result).toBeNull();
    });

    it("does not resize siblings when shrinking or growing within remaining space", () => {
      const shrunk = fitRowImageWidths(
        [
          { width: 354, height: 177 },
          { width: 354, height: 177 },
        ],
        720,
        { pinnedIndex: 0, pinnedWidth: 200, pinnedHeight: 100 }
      );
      expect(shrunk).toEqual([
        { width: 200, height: 100 },
        { width: 354, height: 177 },
      ]);

      const grownWithinRoom = fitRowImageWidths(
        [
          { width: 200, height: 100 },
          { width: 354, height: 177 },
        ],
        720,
        { pinnedIndex: 0, pinnedWidth: 300, pinnedHeight: 150 }
      );
      expect(grownWithinRoom).toEqual([
        { width: 300, height: 150 },
        { width: 354, height: 177 },
      ]);
    });

    it("scales siblings down proportionally when growing past page width and clamps to max", () => {
      const expanded = fitRowImageWidths(
        [
          { width: 354, height: 177 },
          { width: 354, height: 177 },
        ],
        720,
        { pinnedIndex: 0, pinnedWidth: 500, pinnedHeight: 250 }
      );
      expect(expanded).toEqual([
        { width: 500, height: 250 },
        { width: 208, height: 104 },
      ]);
      expect(expanded![0].width + expanded![1].width + IMAGE_ROW_GAP).toBe(720);

      const clamped = fitRowImageWidths(
        [
          { width: 354, height: 177 },
          { width: 354, height: 177 },
        ],
        720,
        { pinnedIndex: 0, pinnedWidth: 700, pinnedHeight: 350 }
      );
      expect(clamped![0].width).toBe(getMaxRowImageWidth(2, 720));
      expect(clamped![1].width).toBe(MIN_ROW_IMAGE_WIDTH);
      expect(clamped![0].width + clamped![1].width + IMAGE_ROW_GAP).toBe(720);
    });
  });
});
