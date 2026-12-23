import type { Node as ProsemirrorNode } from "prosemirror-model";
import { isInlineImageIcon } from "../components/Image";
import { ImageSource } from "./FileHelper";

/** Horizontal gap in pixels between images in a centered image row. */
export const IMAGE_ROW_GAP = 12;

/**
 * Minimum width in pixels for an image in a centered multi-image row.
 * Kept above `InlineIconMaxWidth` (48px) so resizing a row image never turns
 * it into an inline icon.
 */
export const MIN_ROW_IMAGE_WIDTH = 64;

/** Fallback editor content width when DOM measurement is unavailable. */
export const DEFAULT_IMAGE_ROW_PAGE_WIDTH = 720;

/** Horizontal alignment for images and multi-image rows in Break text mode. */
export type ImageRowAlignment = "left" | "center" | "right";

export interface ImageRowItem {
  /** The image ProseMirror node. */
  node: ProsemirrorNode;
  /** Absolute document position of the image node. */
  pos: number;
  /** Zero-based index of the image within the row. */
  index: number;
}

export interface ImageRowSizeInput {
  /** Current width in pixels, if set. */
  width?: number | null;
  /** Current height in pixels, if set. */
  height?: number | null;
}

export interface ImageRowSizeOutput {
  /** Adjusted width in pixels. */
  width: number;
  /** Adjusted height in pixels, preserving aspect ratio when known. */
  height?: number;
}

/**
 * Returns true if the layoutClass represents a Wrap text (floated) image.
 *
 * @param layoutClass the image node's layoutClass attribute.
 * @returns true when the image floats left or right with text alongside it.
 */
export function isWrapLayout(layoutClass?: string | null): boolean {
  return layoutClass === "left-50" || layoutClass === "right-50";
}

/**
 * Returns true if the layoutClass represents a Break text (vertical block)
 * image that can be aligned left, centered, or right and participate in an
 * image row.
 *
 * @param layoutClass the image node's layoutClass attribute.
 * @returns true when the layout is Break text (left, center, or right).
 */
export function isBlockImageLayout(layoutClass?: string | null): boolean {
  return (
    !layoutClass ||
    layoutClass === "block-left" ||
    layoutClass === "block-right"
  );
}

/**
 * Maps a Break text layoutClass to its horizontal alignment.
 *
 * @param layoutClass the image node's layoutClass attribute.
 * @returns "left", "right", or "center".
 */
export function getBlockImageAlignment(
  layoutClass?: string | null
): ImageRowAlignment {
  if (layoutClass === "block-left") {
    return "left";
  }
  if (layoutClass === "block-right") {
    return "right";
  }
  return "center";
}

/**
 * Maps a Break text alignment to its stored layoutClass value.
 *
 * @param alignment the desired horizontal alignment.
 * @returns "block-left", "block-right", or null for centered.
 */
export function layoutClassForBlockAlignment(
  alignment: ImageRowAlignment
): string | null {
  if (alignment === "left") {
    return "block-left";
  }
  if (alignment === "right") {
    return "block-right";
  }
  return null;
}

/**
 * Returns the CSS class list for a decorated image row paragraph.
 *
 * @param alignment the row's horizontal alignment.
 * @returns space-separated class names for the paragraph decoration.
 */
export function getImageRowClassName(alignment: ImageRowAlignment): string {
  if (alignment === "left") {
    return "image-row image-row-left";
  }
  if (alignment === "right") {
    return "image-row image-row-right";
  }
  return "image-row";
}

/**
 * Returns true if the node is a Break text (vertical block) non-icon image
 * that can participate in a multi-image row (left, center, or right aligned).
 *
 * @param node the ProseMirror node to inspect.
 * @returns true if the node is a Break text block image.
 */
export function isBlockImage(node: ProsemirrorNode): boolean {
  if (node.type.name !== "image") {
    return false;
  }

  if (!isBlockImageLayout(node.attrs.layoutClass)) {
    return false;
  }

  if (node.attrs.source === ImageSource.DiagramsNet && !node.attrs.src) {
    return false;
  }

  if (
    isInlineImageIcon({
      layoutClass: node.attrs.layoutClass,
      width: node.attrs.width,
    })
  ) {
    return false;
  }

  return true;
}

/**
 * Inspects a paragraph node and returns its Break text images when the
 * paragraph contains 1 or more Break text images and only optional whitespace
 * text nodes alongside them.
 *
 * @param paragraph the paragraph node to inspect.
 * @param paragraphPos the absolute document position of the paragraph node.
 * @returns the image items in document order, or null if not a Break text image paragraph.
 */
export function getBlockImageParagraphItems(
  paragraph: ProsemirrorNode,
  paragraphPos: number
): ImageRowItem[] | null {
  if (paragraph.type.name !== "paragraph") {
    return null;
  }

  const items: ImageRowItem[] = [];
  let valid = true;

  paragraph.forEach((child, offset) => {
    if (!valid) {
      return;
    }

    if (isBlockImage(child)) {
      items.push({
        node: child,
        pos: paragraphPos + 1 + offset,
        index: items.length,
      });
      return;
    }

    if (child.isText && /^\s*$/.test(child.text ?? "")) {
      return;
    }

    valid = false;
  });

  if (!valid || items.length === 0) {
    return null;
  }

  return items;
}

/**
 * Inspects a paragraph node and returns its Break text images when the
 * paragraph forms a multi-image row (2 or more Break text images, with only
 * optional whitespace text nodes alongside them).
 *
 * @param paragraph the paragraph node to inspect.
 * @param paragraphPos the absolute document position of the paragraph node.
 * @returns the row items in document order, or null if not an image row.
 */
export function getImageRow(
  paragraph: ProsemirrorNode,
  paragraphPos: number
): ImageRowItem[] | null {
  const items = getBlockImageParagraphItems(paragraph, paragraphPos);
  return items && items.length >= 2 ? items : null;
}

/**
 * Returns the horizontal alignment of an image row based on its leading image.
 *
 * @param row the image row items.
 * @returns "left", "center", or "right".
 */
export function getImageRowAlignment(row: ImageRowItem[]): ImageRowAlignment {
  return getBlockImageAlignment(row[0]?.node.attrs.layoutClass);
}

/**
 * Returns the maximum width in pixels available for a single image in a
 * centered row of `count` images within `pageWidth`, leaving at least
 * `MIN_ROW_IMAGE_WIDTH` for every other image in the row.
 *
 * @param count the number of images in the row.
 * @param pageWidth the editor content width in pixels.
 * @returns the maximum width in pixels for one image in the row.
 */
export function getMaxRowImageWidth(count: number, pageWidth: number): number {
  if (count <= 1) {
    return Math.max(MIN_ROW_IMAGE_WIDTH, Math.floor(pageWidth));
  }

  const totalGap = IMAGE_ROW_GAP * (count - 1);
  const available = Math.floor(pageWidth - totalGap);
  return Math.max(
    MIN_ROW_IMAGE_WIDTH,
    available - (count - 1) * MIN_ROW_IMAGE_WIDTH
  );
}

/**
 * Scales a list of weights proportionally so their integer sum does not exceed
 * `budget` while respecting `minWidth` for each entry.
 *
 * @param weights positive target widths for each entry.
 * @param budget total pixel budget to fit within.
 * @param minWidth minimum pixel width per entry.
 * @returns integer widths fitting within `budget`.
 */
function scaleWidthsToBudget(
  weights: number[],
  budget: number,
  minWidth: number
): number[] {
  const count = weights.length;
  if (count === 0) {
    return [];
  }

  const effectiveBudget = Math.max(count * minWidth, Math.floor(budget));
  const result = Array.from({ length: count }, () => 0);
  const active = new Set<number>(weights.map((_, index) => index));
  let remainingBudget = effectiveBudget;

  // Water-filling loop: pin any item that would fall below minWidth.
  while (active.size > 0) {
    let activeWeightSum = 0;
    for (const index of active) {
      activeWeightSum += weights[index];
    }

    const scale =
      activeWeightSum > 0
        ? remainingBudget / activeWeightSum
        : remainingBudget / active.size;

    let pinnedAny = false;
    for (const index of Array.from(active)) {
      const scaled =
        activeWeightSum > 0
          ? weights[index] * scale
          : remainingBudget / active.size;
      if (scaled < minWidth) {
        result[index] = minWidth;
        remainingBudget -= minWidth;
        active.delete(index);
        pinnedAny = true;
      }
    }

    if (!pinnedAny) {
      let floorSum = 0;
      const remainders: { index: number; frac: number }[] = [];

      for (const index of active) {
        const exact =
          activeWeightSum > 0
            ? weights[index] * scale
            : remainingBudget / active.size;
        const floored = Math.max(minWidth, Math.floor(exact));
        result[index] = floored;
        floorSum += floored;
        remainders.push({ index, frac: exact - floored });
      }

      // Distribute leftover pixels (due to flooring) to largest remainders.
      let leftover = remainingBudget - floorSum;
      remainders.sort((a, b) => b.frac - a.frac);
      for (const entry of remainders) {
        if (leftover <= 0) {
          break;
        }
        result[entry.index] += 1;
        leftover -= 1;
      }
      break;
    }
  }

  return result;
}

/**
 * Computes new height preserving an image's aspect ratio when its width changes.
 *
 * @param item the original width and height.
 * @param nextWidth the new width in pixels.
 * @returns the new height in pixels, or undefined if height was not set.
 */
function scaleHeight(
  item: ImageRowSizeInput,
  nextWidth: number
): number | undefined {
  if (!item.height || !item.width) {
    return item.height ?? undefined;
  }

  return Math.max(1, Math.round((nextWidth * item.height) / item.width));
}

/**
 * Computes normalized widths and heights for all images in a centered row so
 * their combined width plus gaps never exceeds `pageWidth`.
 *
 * When `pinnedIndex` and `pinnedWidth` are provided (e.g. during an explicit
 * resize of one image), that image is set to `pinnedWidth` (clamped to the
 * row's maximum allowed width), and sibling images are only scaled down if the
 * new total exceeds `pageWidth`.
 *
 * @param items the current dimensions of each image in the row.
 * @param pageWidth the editor content width in pixels.
 * @param options optional pinned resize target.
 * @returns adjusted dimensions for every image, or null if no change is needed.
 */
export function fitRowImageWidths(
  items: ImageRowSizeInput[],
  pageWidth: number,
  options?: {
    /** Index of the image explicitly being resized. */
    pinnedIndex: number;
    /** Desired width in pixels for the pinned image. */
    pinnedWidth: number;
    /** Optional desired height in pixels for the pinned image. */
    pinnedHeight?: number;
  }
): ImageRowSizeOutput[] | null {
  const count = items.length;
  if (count < 2) {
    return null;
  }

  const totalGap = IMAGE_ROW_GAP * (count - 1);
  const availableWidth = Math.max(
    count * MIN_ROW_IMAGE_WIDTH,
    Math.floor(pageWidth - totalGap)
  );
  const fairShare = Math.max(
    MIN_ROW_IMAGE_WIDTH,
    Math.floor(availableWidth / count)
  );

  // Determine a finite base width for each item. Images without an explicit
  // width or wider than the page default to a fair equal share when normalizing.
  const existingFitted = items
    .map((item) => item.width)
    .filter((w): w is number => !!w && w > 0 && w < pageWidth);
  const fullSizeFallback =
    existingFitted.length > 0 ? Math.max(...existingFitted) : fairShare;

  const baseWidths = items.map((item) => {
    if (!item.width || item.width <= 0) {
      return fullSizeFallback;
    }
    if (item.width >= pageWidth) {
      return fullSizeFallback;
    }
    return Math.max(MIN_ROW_IMAGE_WIDTH, Math.round(item.width));
  });

  if (options) {
    const { pinnedIndex, pinnedWidth, pinnedHeight } = options;
    const maxForPinned = getMaxRowImageWidth(count, pageWidth);
    const clampedPinned = Math.max(
      MIN_ROW_IMAGE_WIDTH,
      Math.min(Math.round(pinnedWidth), maxForPinned)
    );

    const otherIndices = items
      .map((_, index) => index)
      .filter((index) => index !== pinnedIndex);
    const otherWeights = otherIndices.map((index) => baseWidths[index]);
    const otherSum = otherWeights.reduce((sum, w) => sum + w, 0);
    const otherBudget = availableWidth - clampedPinned;

    const nextWidths = [...baseWidths];
    nextWidths[pinnedIndex] = clampedPinned;

    if (otherSum > otherBudget) {
      const scaledOthers = scaleWidthsToBudget(
        otherWeights,
        otherBudget,
        MIN_ROW_IMAGE_WIDTH
      );
      otherIndices.forEach((rowIndex, i) => {
        nextWidths[rowIndex] = scaledOthers[i];
      });
    }

    return items.map((item, index) => {
      const width = nextWidths[index];
      if (index === pinnedIndex) {
        const height =
          pinnedHeight && clampedPinned === Math.round(pinnedWidth)
            ? Math.max(1, Math.round(pinnedHeight))
            : scaleHeight(item, width);
        return { width, height };
      }
      return {
        width,
        height:
          width === item.width
            ? (item.height ?? undefined)
            : scaleHeight(item, width),
      };
    });
  }

  // Automatic normalization: if every item already has a valid stored width
  // and their total fits within the page width, leave them untouched.
  const allHaveWidths = items.every(
    (item) =>
      typeof item.width === "number" &&
      item.width >= MIN_ROW_IMAGE_WIDTH &&
      item.width <= availableWidth
  );
  const currentSum = items.reduce((sum, item) => sum + (item.width ?? 0), 0);

  if (allHaveWidths && currentSum <= availableWidth) {
    return null;
  }

  const weightSum = baseWidths.reduce((sum, w) => sum + w, 0);
  const nextWidths =
    weightSum <= availableWidth
      ? baseWidths
      : scaleWidthsToBudget(baseWidths, availableWidth, MIN_ROW_IMAGE_WIDTH);

  const changed = items.some((item, index) => item.width !== nextWidths[index]);
  if (!changed) {
    return null;
  }

  return items.map((item, index) => ({
    width: nextWidths[index],
    height:
      nextWidths[index] === item.width
        ? (item.height ?? undefined)
        : scaleHeight(item, nextWidths[index]),
  }));
}
