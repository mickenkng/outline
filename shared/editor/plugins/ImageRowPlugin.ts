import type { Node as ProsemirrorNode, Slice } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";
import { getDataTransferFiles } from "../../utils/files";
import type { Options as InsertFilesOptions } from "../commands/insertFiles";
import insertFiles from "../commands/insertFiles";
import { changedDescendants } from "../lib/changedDescendants";
import { contentWidth } from "../lib/contentWidth";
import { getEventTargetElement } from "../lib/eventTarget";
import FileHelper from "../lib/FileHelper";
import {
  DEFAULT_IMAGE_ROW_PAGE_WIDTH,
  fitRowImageWidths,
  getBlockImageAlignment,
  getBlockImageParagraphItems,
  getImageRow,
  getImageRowAlignment,
  getImageRowClassName,
  type ImageRowItem,
  isBlockImage,
} from "../lib/imageRow";
import { isLocalDocChange, stopCapturingUndo } from "../lib/multiplayer";
import uploadPlaceholder from "../lib/uploadPlaceholder";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";

export type ImageRowDropSide = "left" | "right";

interface ImageRowDropTarget {
  paragraphPos: number;
  slotIndex: number;
  insertPos: number;
  imagePos: number;
  imageSize: number;
  side: ImageRowDropSide;
  rowLayoutClass: string | null;
}

interface ResolvedRowSlot extends ImageRowDropTarget {
  paragraph: ProsemirrorNode;
  items: ImageRowItem[];
}

interface ImageRowPluginState {
  dropTarget: ImageRowDropTarget | null;
}

interface ImageRowPluginMeta {
  dropTarget?: ImageRowDropTarget | null;
  skipNormalize?: boolean;
}

export const imageRowPluginKey = new PluginKey<ImageRowPluginState>(
  "image-row"
);

/**
 * Checks whether a slice consists solely of inline image nodes (not wrapped in
 * a block node such as a paragraph). Used to distinguish individual image drags
 * from whole-paragraph/whole-row block drags initiated by the left gutter handle.
 *
 * @param slice the dragged ProseMirror slice.
 * @returns the inline image nodes, or null if the slice contains other content.
 */
function extractInlineImages(slice: Slice): ProsemirrorNode[] | null {
  if (slice.openStart !== 0 || slice.openEnd !== 0) {
    return null;
  }

  const images: ProsemirrorNode[] = [];
  let valid = true;

  slice.content.forEach((child) => {
    if (!valid) {
      return;
    }

    if (child.type.name === "image") {
      images.push(child);
      return;
    }

    if (child.isText && /^\s*$/.test(child.text ?? "")) {
      return;
    }

    valid = false;
  });

  if (!valid || images.length === 0) {
    return null;
  }

  return images;
}

/**
 * Extracts image nodes from a pasted ProseMirror slice, handling both bare
 * inline images and images wrapped in a single paragraph (as produced when
 * copying an image inside Outline).
 *
 * @param slice the pasted ProseMirror slice.
 * @returns the image nodes, or null if the slice contains non-image content.
 */
function extractPastedImages(slice: Slice): ProsemirrorNode[] | null {
  const images: ProsemirrorNode[] = [];
  let valid = true;

  const visit = (node: ProsemirrorNode, allowParagraph: boolean) => {
    if (!valid) {
      return;
    }

    if (node.type.name === "image") {
      images.push(node);
      return;
    }

    if (node.isText && /^\s*$/.test(node.text ?? "")) {
      return;
    }

    if (allowParagraph && node.type.name === "paragraph") {
      node.forEach((child) => visit(child, false));
      return;
    }

    valid = false;
  };

  slice.content.forEach((child) =>
    visit(child, slice.content.childCount === 1)
  );

  if (!valid || images.length === 0) {
    return null;
  }

  return images;
}

/**
 * Checks whether a paragraph contains at least one Break text block image.
 *
 * @param paragraph the paragraph node to inspect.
 * @returns true when any child is a Break text block image.
 */
function hasBlockImage(paragraph: ProsemirrorNode): boolean {
  let found = false;
  paragraph.forEach((child) => {
    if (!found && isBlockImage(child)) {
      found = true;
    }
  });
  return found;
}

/**
 * Resolves a DOM element inside a `.component-image` wrapper to the enclosing
 * image node position and node in the editor document.
 *
 * @param view the editor view.
 * @param componentImage the `.component-image` DOM element.
 * @returns the resolved image position and node, or null if not resolvable.
 */
function resolveComponentImage(
  view: EditorView,
  componentImage: Element
): { imagePos: number; node: ProsemirrorNode } | null {
  let imagePos: number;
  try {
    imagePos = view.posAtDOM(componentImage, 0);
  } catch {
    return null;
  }

  // `posAtDOM` on a NodeView wrapper can resolve to the position just before
  // or inside the image node; check both the direct node and enclosing image.
  let node = view.state.doc.nodeAt(imagePos);
  if (!node || node.type.name !== "image") {
    const $resolved = view.state.doc.resolve(imagePos);
    if ($resolved.parent.type.name === "image") {
      imagePos = $resolved.before();
      node = $resolved.parent;
    } else if (imagePos > 0) {
      const prevNode = view.state.doc.nodeAt(imagePos - 1);
      if (prevNode && prevNode.type.name === "image") {
        imagePos -= 1;
        node = prevNode;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }

  return { imagePos, node };
}

/**
 * Resolves a DOM element inside the editor to its enclosing Break text image
 * paragraph (containing 1 or more Break text images and only optional spaces).
 *
 * @param view the editor view.
 * @param targetElement the hovered or clicked DOM element.
 * @returns the resolved paragraph and its block image items, or null.
 */
function resolveBlockImageParagraph(
  view: EditorView,
  targetElement: Element
): {
  paragraph: ProsemirrorNode;
  paragraphPos: number;
  items: ImageRowItem[];
} | null {
  if (!view.dom.contains(targetElement)) {
    return null;
  }

  // Never target captions for image row drops or slot clicks.
  if (targetElement.closest(`.${EditorStyleHelper.imageCaption}`)) {
    return null;
  }

  let paragraphPos: number | null = null;
  let paragraph: ProsemirrorNode | null = null;

  const componentImage = targetElement.closest(".component-image");
  if (componentImage && view.dom.contains(componentImage)) {
    const resolved = resolveComponentImage(view, componentImage);
    if (resolved) {
      const $pos = view.state.doc.resolve(resolved.imagePos);
      if ($pos.depth >= 1 && $pos.parent.type.name === "paragraph") {
        paragraphPos = $pos.before();
        paragraph = $pos.parent;
      }
    }
  }

  if (!paragraph || paragraphPos === null) {
    const paragraphEl = targetElement.closest("p");
    if (!paragraphEl || !view.dom.contains(paragraphEl)) {
      return null;
    }
    let domPos: number;
    try {
      domPos = view.posAtDOM(paragraphEl, 0);
    } catch {
      return null;
    }
    const $pos = view.state.doc.resolve(domPos);
    for (let depth = $pos.depth; depth >= 1; depth -= 1) {
      if ($pos.node(depth).type.name === "paragraph") {
        paragraphPos = $pos.before(depth);
        paragraph = $pos.node(depth);
        break;
      }
    }
  }

  if (!paragraph || paragraphPos === null) {
    return null;
  }

  const items = getBlockImageParagraphItems(paragraph, paragraphPos);
  if (!items) {
    return null;
  }

  return { paragraph, paragraphPos, items };
}

/**
 * Resolves a pointer event over a Break text image paragraph (including the
 * gaps between images and the margins to the left/right) to the exact insertion
 * slot (0..items.length).
 *
 * When `checkVerticalEdgeZone` is true (during drag-and-drop), hovering near
 * the top or bottom edge of the row returns null so ProseMirror can drop the
 * image onto a new line above or below the row instead.
 *
 * @param view the editor view.
 * @param event the mouse or drag event.
 * @param options slot resolution options.
 * @returns the resolved row slot, or null if not over a row slot.
 */
function findRowSlotAtPoint(
  view: EditorView,
  event: MouseEvent | DragEvent,
  options: { checkVerticalEdgeZone: boolean }
): ResolvedRowSlot | null {
  const targetElement = getEventTargetElement(event);
  if (!targetElement) {
    return null;
  }

  const resolved = resolveBlockImageParagraph(view, targetElement);
  if (!resolved) {
    return null;
  }

  const { paragraph, paragraphPos, items } = resolved;

  const rects: DOMRect[] = [];
  for (const item of items) {
    const dom = view.nodeDOM(item.pos);
    if (!(dom instanceof HTMLElement)) {
      return null;
    }
    const wrapper =
      dom.querySelector<HTMLElement>(`.${EditorStyleHelper.imageWrapper}`) ??
      dom;
    const rect = wrapper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    rects.push(rect);
  }

  if (options.checkVerticalEdgeZone) {
    const rowTop = Math.min(...rects.map((r) => r.top));
    const rowBottom = Math.max(...rects.map((r) => r.bottom));
    const rowHeight = rowBottom - rowTop;
    const edgeZone = Math.min(18, Math.max(8, rowHeight * 0.16));
    if (
      event.clientY < rowTop + edgeZone ||
      event.clientY > rowBottom - edgeZone
    ) {
      return null;
    }
  }

  let slotIndex = items.length;
  for (let i = 0; i < rects.length; i += 1) {
    const midpoint = rects[i].left + rects[i].width / 2;
    if (event.clientX < midpoint) {
      slotIndex = i;
      break;
    }
  }

  const isLeading = slotIndex === 0;
  const anchor = isLeading ? items[0] : items[slotIndex - 1];
  const side: ImageRowDropSide = isLeading ? "left" : "right";
  const insertPos = isLeading ? anchor.pos : anchor.pos + anchor.node.nodeSize;
  const rowLayoutClass = items[0].node.attrs.layoutClass ?? null;

  return {
    paragraph,
    paragraphPos,
    items,
    slotIndex,
    insertPos,
    imagePos: anchor.pos,
    imageSize: anchor.node.nodeSize,
    side,
    rowLayoutClass,
  };
}

/**
 * Checks whether two drop targets represent the exact same slot.
 *
 * @param a first target.
 * @param b second target.
 * @returns true when both targets refer to the same row slot.
 */
function isSameDropTarget(
  a: ImageRowDropTarget | null,
  b: ImageRowDropTarget | null
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return (
    a.paragraphPos === b.paragraphPos &&
    a.slotIndex === b.slotIndex &&
    a.imagePos === b.imagePos &&
    a.imageSize === b.imageSize &&
    a.side === b.side
  );
}

/**
 * Checks whether a paragraph contains only the selected node plus optional
 * whitespace text, so removing that node leaves an empty paragraph that should
 * be removed cleanly.
 *
 * @param paragraph the source paragraph node.
 * @param paragraphPos the absolute position of the paragraph.
 * @param from start of the selection inside the paragraph.
 * @param to end of the selection inside the paragraph.
 * @returns true when deleting `[from, to]` leaves no non-whitespace content.
 */
function isOnlyNonWhitespaceInParagraph(
  paragraph: ProsemirrorNode,
  paragraphPos: number,
  from: number,
  to: number
): boolean {
  let hasOtherContent = false;
  paragraph.forEach((child, offset) => {
    if (hasOtherContent) {
      return;
    }
    const childFrom = paragraphPos + 1 + offset;
    const childTo = childFrom + child.nodeSize;
    if (childFrom >= from && childTo <= to) {
      return;
    }
    if (child.isText && /^\s*$/.test(child.text ?? "")) {
      return;
    }
    hasOtherContent = true;
  });
  return !hasOtherContent;
}

/**
 * Normalizes a list of image nodes for a Break text row: harmonizes every
 * image's `layoutClass` to `rowLayoutClass` and scales oversized widths via
 * `fitRowImageWidths` so the row fits within `pageWidth`.
 *
 * @param nodes image nodes in desired row order.
 * @param rowLayoutClass the shared Break text layoutClass for the row.
 * @param pageWidth the measured editor content width in pixels.
 * @returns normalized ProseMirror image nodes.
 */
function buildNormalizedRowNodes(
  nodes: ProsemirrorNode[],
  rowLayoutClass: string | null,
  pageWidth: number
): ProsemirrorNode[] {
  const adjusted =
    nodes.length >= 2
      ? fitRowImageWidths(
          nodes.map((node) => ({
            width: node.attrs.width,
            height: node.attrs.height,
          })),
          pageWidth
        )
      : null;

  return nodes.map((node, index) => {
    const nextWidth = adjusted ? adjusted[index].width : node.attrs.width;
    const nextHeight = adjusted ? adjusted[index].height : node.attrs.height;
    const currentLayoutClass = node.attrs.layoutClass ?? null;

    if (
      node.attrs.width === nextWidth &&
      node.attrs.height === nextHeight &&
      currentLayoutClass === rowLayoutClass
    ) {
      return node;
    }

    return node.type.create(
      {
        ...node.attrs,
        title: null,
        width: nextWidth,
        height: nextHeight,
        layoutClass: rowLayoutClass,
      },
      node.content,
      node.marks
    );
  });
}

/**
 * Resolves the active source selection for an internal ProseMirror drag.
 *
 * @param view the editor view.
 * @returns the source selection being dragged.
 */
function getDragSourceSelection(view: EditorView): Selection {
  if (
    view.dragging &&
    "node" in view.dragging &&
    view.dragging.node instanceof Selection
  ) {
    return view.dragging.node;
  }
  return view.state.selection;
}

/**
 * Checks whether dropping an internal moved image onto `slot` would be a no-op
 * because the image already sits at that exact slot in the same paragraph.
 *
 * @param view the editor view.
 * @param slot the candidate target slot.
 * @returns true if dropping here would not move the image.
 */
function isNoOpSelfDrop(view: EditorView, slot: ResolvedRowSlot): boolean {
  if (!view.dragging?.move) {
    return false;
  }

  const sourceSelection = getDragSourceSelection(view);
  const $sourceFrom = view.state.doc.resolve(sourceSelection.from);
  if (
    $sourceFrom.depth < 1 ||
    $sourceFrom.parent.type.name !== "paragraph" ||
    $sourceFrom.before() !== slot.paragraphPos
  ) {
    return false;
  }

  const sourceIndex = slot.items.findIndex(
    (item) => item.pos === sourceSelection.from
  );
  return (
    sourceIndex !== -1 &&
    (slot.slotIndex === sourceIndex || slot.slotIndex === sourceIndex + 1)
  );
}

/**
 * Builds decorations for Break text image rows, visible paste-slot carets, and
 * active drag-and-drop slot indicators.
 *
 * @param state the current editor state.
 * @param pluginState the current image row plugin state.
 * @returns a DecorationSet for image row layout and indicators.
 */
function buildImageRowDecorations(
  state: EditorState,
  pluginState: ImageRowPluginState | undefined
): DecorationSet {
  const decorations: Decoration[] = [];
  const placeholderDecorations = uploadPlaceholder.getState(state)?.decorations;
  const dropTarget = pluginState?.dropTarget ?? null;

  state.doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") {
      return true;
    }

    const row = getImageRow(node, pos);
    if (row) {
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: getImageRowClassName(getImageRowAlignment(row)),
        })
      );
      return false;
    }

    // Also treat a paragraph with one Break text image plus an uploading image
    // placeholder as an image row so the preview renders side-by-side.
    if (placeholderDecorations && node.childCount >= 1) {
      let blockCount = 0;
      let firstLayoutClass: string | null | undefined = null;
      let onlyImagesOrSpace = true;

      node.forEach((child) => {
        if (isBlockImage(child)) {
          if (blockCount === 0) {
            firstLayoutClass = child.attrs.layoutClass;
          }
          blockCount += 1;
        } else if (!(child.isText && /^\s*$/.test(child.text ?? ""))) {
          onlyImagesOrSpace = false;
        }
      });

      if (onlyImagesOrSpace && blockCount === 1) {
        const activeUploads = placeholderDecorations.find(
          pos + 1,
          pos + node.nodeSize - 1,
          (spec) =>
            !!spec.key?.startsWith("upload-") &&
            !spec.key.startsWith("upload-status-")
        );
        if (activeUploads.length > 0) {
          decorations.push(
            Decoration.node(pos, pos + node.nodeSize, {
              class: getImageRowClassName(
                getBlockImageAlignment(firstLayoutClass)
              ),
            })
          );
        }
      }
    }

    return false;
  });

  // Render a vertical caret anchored to the adjacent image's wrapper so its
  // height matches only the image (never the caption) and never shifts layout
  // on single-image paragraphs.
  const { selection } = state;
  if (
    !dropTarget &&
    selection instanceof TextSelection &&
    selection.empty &&
    selection.$from.depth >= 1 &&
    selection.$from.parent.type.name === "paragraph"
  ) {
    const paragraphPos = selection.$from.before();
    const items = getBlockImageParagraphItems(
      selection.$from.parent,
      paragraphPos
    );
    if (items) {
      const slotIndex = items.filter(
        (item) => item.pos < selection.from
      ).length;
      const isLeading = slotIndex === 0;
      const anchor = isLeading ? items[0] : items[slotIndex - 1];
      const caretSide: ImageRowDropSide = isLeading ? "left" : "right";

      decorations.push(
        Decoration.node(anchor.pos, anchor.pos + anchor.node.nodeSize, {
          class: "image-row-caret-target",
          "data-caret-side": caretSide,
        })
      );
    }
  }

  if (dropTarget) {
    const node = state.doc.nodeAt(dropTarget.imagePos);
    if (node && isBlockImage(node)) {
      decorations.push(
        Decoration.node(
          dropTarget.imagePos,
          dropTarget.imagePos + node.nodeSize,
          {
            class: "image-row-drop-target",
            "data-drop-side": dropTarget.side,
          }
        )
      );
    }
  }

  return DecorationSet.create(state.doc, decorations);
}

/**
 * ProseMirror plugin that manages Break text multi-image rows:
 * - Decorates paragraphs containing 2+ Break text images with `.image-row`
 *   (and `.image-row-left` / `.image-row-right` for aligned rows).
 * - Normalizes image widths and harmonizes alignment in rows while preserving
 *   history so Ctrl+Z reverts the insertion and sibling resize in one step.
 * - Escapes invalid TextSelections that land inside an `image` atom so typing
 *   and pressing Enter never split or duplicate images.
 * - Supports dragging any image (from elsewhere in the document, within the
 *   same row, or from the OS) into any slot (left, between, right) of a Break
 *   text image or row, while whole-row dragging uses the left-gutter handle.
 * - Makes before/between/after slots clickable with a visible caret and handles
 *   Ctrl+V pasting of copied images into any slot (while preserving replace on
 *   selected images).
 *
 * @param getUploadOptions callback returning upload options for file drops.
 * @returns the configured ProseMirror plugin.
 */
export function imageRowPlugin(
  getUploadOptions?: () => InsertFilesOptions | undefined
): Plugin<ImageRowPluginState> {
  let measuredPageWidth = DEFAULT_IMAGE_ROW_PAGE_WIDTH;

  const updateDropTarget = (
    view: EditorView,
    nextTarget: ImageRowDropTarget | null
  ) => {
    const current = imageRowPluginKey.getState(view.state)?.dropTarget ?? null;
    if (isSameDropTarget(current, nextTarget)) {
      return;
    }

    view.dispatch(
      view.state.tr
        .setMeta(imageRowPluginKey, {
          dropTarget: nextTarget,
          skipNormalize: true,
        } satisfies ImageRowPluginMeta)
        .setMeta("addToHistory", false)
    );
  };

  return new Plugin<ImageRowPluginState>({
    key: imageRowPluginKey,
    state: {
      init: (): ImageRowPluginState => ({
        dropTarget: null,
      }),
      apply: (tr, value): ImageRowPluginState => {
        const meta = tr.getMeta(imageRowPluginKey) as
          | ImageRowPluginMeta
          | undefined;

        let dropTarget = value.dropTarget;

        if (meta && "dropTarget" in meta) {
          dropTarget = meta.dropTarget ?? null;
        } else if (tr.docChanged && dropTarget) {
          dropTarget = null;
        }

        if (dropTarget === value.dropTarget) {
          return value;
        }

        return { dropTarget };
      },
    },
    view: (editorView) => {
      const refreshPageWidth = () => {
        const measured = contentWidth(editorView.dom);
        if (Number.isFinite(measured) && measured > 0) {
          measuredPageWidth = measured;
        }
      };

      refreshPageWidth();

      let observer: ResizeObserver | undefined;
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(refreshPageWidth);
        observer.observe(editorView.dom);
      }

      return {
        update: () => {
          refreshPageWidth();
        },
        destroy: () => {
          observer?.disconnect();
        },
      };
    },
    appendTransaction: (transactions, oldState, newState) => {
      const tr = newState.tr;
      let modified = false;
      let docNormalized = false;

      // Normalize oversized Break text rows and harmonize row alignment on
      // local document changes (skipping undo/redo and already-normalized steps).
      const hasLocalDocChange = transactions.some(
        (transaction) =>
          isLocalDocChange(transaction, newState) &&
          !transaction.getMeta("history$") &&
          !(
            transaction.getMeta(imageRowPluginKey) as
              | ImageRowPluginMeta
              | undefined
          )?.skipNormalize
      );

      if (hasLocalDocChange) {
        changedDescendants(oldState.doc, newState.doc, 0, (node, pos) => {
          if (node.type.name !== "paragraph") {
            return;
          }

          const row = getImageRow(node, pos);
          if (!row) {
            return;
          }

          const rowLayoutClass = row[0].node.attrs.layoutClass ?? null;
          const adjusted = fitRowImageWidths(
            row.map((item) => ({
              width: item.node.attrs.width,
              height: item.node.attrs.height,
            })),
            measuredPageWidth
          );

          row.forEach((item, index) => {
            const nextWidth = adjusted
              ? adjusted[index].width
              : item.node.attrs.width;
            const nextHeight = adjusted
              ? adjusted[index].height
              : item.node.attrs.height;
            const currentLayoutClass = item.node.attrs.layoutClass ?? null;
            if (
              item.node.attrs.width !== nextWidth ||
              item.node.attrs.height !== nextHeight ||
              currentLayoutClass !== rowLayoutClass
            ) {
              modified = true;
              docNormalized = true;
              tr.setNodeMarkup(item.pos, undefined, {
                ...item.node.attrs,
                width: nextWidth,
                height: nextHeight,
                layoutClass: rowLayoutClass,
              });
            }
          });
        });
      }

      // Never allow an empty TextSelection to remain inside an `image` atom
      // (which has `content: "text*"` in the schema); leaving the cursor there
      // causes baseKeymap Enter/splitBlock to split and duplicate the image.
      const activeSelection = tr.selection;
      if (
        activeSelection instanceof TextSelection &&
        activeSelection.empty &&
        activeSelection.$from.depth >= 2 &&
        activeSelection.$from.parent.type.name === "image"
      ) {
        const $from = activeSelection.$from;
        const targetPos =
          oldState.selection.from >= $from.after()
            ? $from.before()
            : $from.after();
        tr.setSelection(TextSelection.create(tr.doc, targetPos));
        modified = true;
      }

      if (!modified) {
        return null;
      }

      if (docNormalized) {
        const existingMeta = tr.getMeta(imageRowPluginKey) as
          | ImageRowPluginMeta
          | undefined;
        tr.setMeta(imageRowPluginKey, {
          ...existingMeta,
          skipNormalize: true,
        } satisfies ImageRowPluginMeta);
      }

      // Crucial for both y-prosemirror and prosemirror-history: if any
      // triggering transaction modified the document with history enabled,
      // this appended transaction MUST NOT set `addToHistory: false`, or
      // y-prosemirror will mark the entire Yjs update non-undoable and Ctrl+Z
      // will skip the pasted/dropped image completely.
      const inheritsHistory = transactions.some(
        (transaction) =>
          transaction.docChanged &&
          transaction.getMeta("addToHistory") !== false
      );
      if (!inheritsHistory) {
        tr.setMeta("addToHistory", false);
      }

      return tr;
    },
    props: {
      decorations: (state) =>
        buildImageRowDecorations(state, imageRowPluginKey.getState(state)),
      handlePaste: (view, _event, slice) => {
        if (!view.editable) {
          return false;
        }

        const pastedImages = extractPastedImages(slice);
        if (!pastedImages) {
          return false;
        }

        const { state } = view;
        const { selection } = state;

        // With an image selected, pasting a single copied image replaces it in
        // place (matching UploadPlugin's replace behavior for OS image files).
        if (
          selection instanceof NodeSelection &&
          selection.node.type.name === "image" &&
          pastedImages.length === 1
        ) {
          const existing = selection.node;
          const incoming = pastedImages[0];
          const replacement = incoming.type.create(
            {
              ...incoming.attrs,
              layoutClass: existing.attrs.layoutClass ?? null,
            },
            incoming.content,
            incoming.marks
          );

          stopCapturingUndo(state);
          const tr = state.tr.replaceWith(
            selection.from,
            selection.to,
            replacement
          );
          tr.setSelection(NodeSelection.create(tr.doc, selection.from));
          view.dispatch(tr.setMeta("uiEvent", "paste").scrollIntoView());
          return true;
        }

        // With an empty TextSelection in a Break text image paragraph slot,
        // insert the pasted image(s) directly at that slot and normalize the row
        // in one atomic undoable transaction.
        if (
          selection instanceof TextSelection &&
          selection.empty &&
          selection.$from.depth >= 1 &&
          selection.$from.parent.type.name === "paragraph"
        ) {
          const paragraphPos = selection.$from.before();
          const paragraph = selection.$from.parent;
          const items = getBlockImageParagraphItems(paragraph, paragraphPos);
          if (!items) {
            return false;
          }

          const slotIndex = items.filter(
            (item) => item.pos < selection.from
          ).length;
          const rowLayoutClass = items[0].node.attrs.layoutClass ?? null;
          const rawNodes = items.map((item) => item.node);
          rawNodes.splice(slotIndex, 0, ...pastedImages);

          const nextNodes = buildNormalizedRowNodes(
            rawNodes,
            rowLayoutClass,
            measuredPageWidth
          );

          let nextSelectedPos = paragraphPos + 1;
          for (let i = 0; i < slotIndex + pastedImages.length - 1; i += 1) {
            nextSelectedPos += nextNodes[i].nodeSize;
          }

          stopCapturingUndo(state);
          const tr = state.tr.replaceWith(
            paragraphPos + 1,
            paragraphPos + paragraph.nodeSize - 1,
            nextNodes
          );
          tr.setSelection(NodeSelection.create(tr.doc, nextSelectedPos))
            .setMeta(imageRowPluginKey, {
              dropTarget: null,
              skipNormalize: true,
            } satisfies ImageRowPluginMeta)
            .setMeta("uiEvent", "paste")
            .scrollIntoView();
          view.dispatch(tr);
          return true;
        }

        return false;
      },
      handleDrop: (view, event, slice, moved) => {
        if (!view.editable || !view.dragging) {
          return false;
        }

        // Let whole-block / whole-row drags (from the left gutter DragHandle)
        // flow through ProseMirror's standard block drop pipeline.
        const inlineImages = extractInlineImages(slice);
        if (!inlineImages) {
          return false;
        }

        const targetElement = getEventTargetElement(event);
        if (targetElement?.closest(`.${EditorStyleHelper.imageCaption}`)) {
          return true;
        }

        const { state } = view;
        const sourceSelection = getDragSourceSelection(view);
        const $sourceFrom = state.doc.resolve(sourceSelection.from);
        const sourceParagraphPos =
          $sourceFrom.depth >= 1 && $sourceFrom.parent.type.name === "paragraph"
            ? $sourceFrom.before()
            : -1;

        const slot = findRowSlotAtPoint(view, event, {
          checkVerticalEdgeZone: true,
        });

        if (slot) {
          if (isNoOpSelfDrop(view, slot)) {
            updateDropTarget(view, null);
            return true;
          }

          stopCapturingUndo(state);

          // Case 1: Reordering or duplicating within the same Break text paragraph.
          if (sourceParagraphPos === slot.paragraphPos) {
            const sourceIndex = slot.items.findIndex(
              (item) => item.pos === sourceSelection.from
            );
            const rawNodes = slot.items.map((item) => item.node);
            let insertAt = slot.slotIndex;

            if (moved && sourceIndex !== -1) {
              rawNodes.splice(sourceIndex, 1);
              if (sourceIndex < insertAt) {
                insertAt -= 1;
              }
            }

            rawNodes.splice(insertAt, 0, ...inlineImages);
            const nextNodes = buildNormalizedRowNodes(
              rawNodes,
              slot.rowLayoutClass,
              measuredPageWidth
            );

            let nextSelectedPos = slot.paragraphPos + 1;
            for (let i = 0; i < insertAt; i += 1) {
              nextSelectedPos += nextNodes[i].nodeSize;
            }

            const tr = state.tr.replaceWith(
              slot.paragraphPos + 1,
              slot.paragraphPos + slot.paragraph.nodeSize - 1,
              nextNodes
            );
            tr.setSelection(NodeSelection.create(tr.doc, nextSelectedPos))
              .setMeta(imageRowPluginKey, {
                dropTarget: null,
                skipNormalize: true,
              } satisfies ImageRowPluginMeta)
              .setMeta("uiEvent", "drop")
              .scrollIntoView();
            view.focus();
            view.dispatch(tr);
            return true;
          }

          // Case 2: Moving or copying image(s) from another paragraph into this row.
          const rawTargetNodes = slot.items.map((item) => item.node);
          rawTargetNodes.splice(slot.slotIndex, 0, ...inlineImages);
          const nextTargetNodes = buildNormalizedRowNodes(
            rawTargetNodes,
            slot.rowLayoutClass,
            measuredPageWidth
          );

          const tr = state.tr;
          if (moved) {
            if (
              sourceParagraphPos !== -1 &&
              isOnlyNonWhitespaceInParagraph(
                $sourceFrom.parent,
                sourceParagraphPos,
                sourceSelection.from,
                sourceSelection.to
              )
            ) {
              tr.delete(
                sourceParagraphPos,
                sourceParagraphPos + $sourceFrom.parent.nodeSize
              );
            } else {
              tr.delete(sourceSelection.from, sourceSelection.to);
            }
          }

          const mappedTargetPos = tr.mapping.map(slot.paragraphPos);
          const mappedTargetParagraph = tr.doc.nodeAt(mappedTargetPos);
          if (
            !mappedTargetParagraph ||
            mappedTargetParagraph.type.name !== "paragraph"
          ) {
            return false;
          }

          tr.replaceWith(
            mappedTargetPos + 1,
            mappedTargetPos + mappedTargetParagraph.nodeSize - 1,
            nextTargetNodes
          );

          let nextSelectedPos = mappedTargetPos + 1;
          for (let i = 0; i < slot.slotIndex; i += 1) {
            nextSelectedPos += nextTargetNodes[i].nodeSize;
          }

          tr.setSelection(NodeSelection.create(tr.doc, nextSelectedPos))
            .setMeta(imageRowPluginKey, {
              dropTarget: null,
              skipNormalize: true,
            } satisfies ImageRowPluginMeta)
            .setMeta("uiEvent", "drop")
            .scrollIntoView();
          view.focus();
          view.dispatch(tr);
          return true;
        }

        // Fallback when dropping near the top/bottom edge of a Break text image
        // paragraph: place the dragged image(s) in their own paragraph above or
        // below so they never split the row unexpectedly.
        const coords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        if (!coords) {
          return false;
        }

        const $mouse = state.doc.resolve(coords.pos);
        let paragraphDepth = -1;
        for (let d = $mouse.depth; d >= 1; d -= 1) {
          if ($mouse.node(d).type.name === "paragraph") {
            paragraphDepth = d;
            break;
          }
        }
        if (
          paragraphDepth === -1 ||
          !hasBlockImage($mouse.node(paragraphDepth))
        ) {
          return false;
        }

        const targetParagraphPos = $mouse.before(paragraphDepth);
        const targetParagraphEnd = $mouse.after(paragraphDepth);
        const targetDom = view.nodeDOM(targetParagraphPos);
        let insertAfter = true;
        if (targetDom instanceof HTMLElement) {
          const rect = targetDom.getBoundingClientRect();
          insertAfter = event.clientY >= rect.top + rect.height / 2;
        }

        const rawInsertPos = insertAfter
          ? targetParagraphEnd
          : targetParagraphPos;

        if (
          moved &&
          sourceParagraphPos === targetParagraphPos &&
          isOnlyNonWhitespaceInParagraph(
            $sourceFrom.parent,
            sourceParagraphPos,
            sourceSelection.from,
            sourceSelection.to
          )
        ) {
          return true;
        }

        stopCapturingUndo(state);
        const tr = state.tr;
        if (moved) {
          if (
            sourceParagraphPos !== -1 &&
            sourceParagraphPos !== targetParagraphPos &&
            isOnlyNonWhitespaceInParagraph(
              $sourceFrom.parent,
              sourceParagraphPos,
              sourceSelection.from,
              sourceSelection.to
            )
          ) {
            tr.delete(
              sourceParagraphPos,
              sourceParagraphPos + $sourceFrom.parent.nodeSize
            );
          } else {
            tr.delete(sourceSelection.from, sourceSelection.to);
          }
        }

        const mappedInsertPos = tr.mapping.map(rawInsertPos);
        const newParagraph = state.schema.nodes.paragraph.create(
          {},
          inlineImages
        );
        tr.insert(mappedInsertPos, newParagraph);
        tr.setSelection(NodeSelection.create(tr.doc, mappedInsertPos + 1))
          .setMeta(imageRowPluginKey, {
            dropTarget: null,
            skipNormalize: true,
          } satisfies ImageRowPluginMeta)
          .setMeta("uiEvent", "drop")
          .scrollIntoView();
        view.focus();
        view.dispatch(tr);
        return true;
      },
      handleDOMEvents: {
        mousedown: (view, event) => {
          if (!view.editable || event.button !== 0) {
            return false;
          }

          const targetElement = getEventTargetElement(event);
          if (
            !targetElement ||
            targetElement.closest(
              `.${EditorStyleHelper.imageWrapper}, .${EditorStyleHelper.imageCaption}, button, a, input`
            )
          ) {
            return false;
          }

          const slot = findRowSlotAtPoint(view, event, {
            checkVerticalEdgeZone: false,
          });
          if (!slot) {
            return false;
          }

          event.preventDefault();
          view.focus();
          view.dispatch(
            view.state.tr
              .setSelection(
                TextSelection.create(view.state.doc, slot.insertPos)
              )
              .setMeta("addToHistory", false)
          );
          return true;
        },
        dragover: (view, event) => {
          if (!view.editable) {
            return false;
          }

          const targetElement = getEventTargetElement(event);
          if (targetElement?.closest(`.${EditorStyleHelper.imageCaption}`)) {
            updateDropTarget(view, null);
            return false;
          }

          const isInternalImageDrag =
            !!view.dragging && !!extractInlineImages(view.dragging.slice);
          const isExternalFileDrag =
            !view.dragging && !!event.dataTransfer?.types?.includes("Files");

          if (!isInternalImageDrag && !isExternalFileDrag) {
            updateDropTarget(view, null);
            return false;
          }

          const slot = findRowSlotAtPoint(view, event, {
            checkVerticalEdgeZone: true,
          });
          if (!slot) {
            updateDropTarget(view, null);
            return false;
          }

          if (isInternalImageDrag && isNoOpSelfDrop(view, slot)) {
            event.preventDefault();
            updateDropTarget(view, null);
            return true;
          }

          event.preventDefault();
          updateDropTarget(view, {
            paragraphPos: slot.paragraphPos,
            slotIndex: slot.slotIndex,
            insertPos: slot.insertPos,
            imagePos: slot.imagePos,
            imageSize: slot.imageSize,
            side: slot.side,
            rowLayoutClass: slot.rowLayoutClass,
          });
          return true;
        },
        dragleave: (view, event) => {
          const related = event.relatedTarget;
          if (
            !(related instanceof globalThis.Node) ||
            !view.dom.contains(related)
          ) {
            updateDropTarget(view, null);
          }
          return false;
        },
        dragend: (view) => {
          updateDropTarget(view, null);
          view.dom.classList.remove("dragging");
          return false;
        },
        drop: (view, event) => {
          updateDropTarget(view, null);

          if (!view.editable) {
            return false;
          }

          // Let internal editor drags (including single-image slot drags and
          // whole-row gutter drags) flow through ProseMirror's handleDrop.
          if (view.dragging) {
            view.dom.classList.remove("dragging");
            return false;
          }

          const slot = findRowSlotAtPoint(view, event, {
            checkVerticalEdgeZone: true,
          });
          if (!slot) {
            return false;
          }

          const files = getDataTransferFiles(event);
          if (files.length === 0) {
            return false;
          }

          const uploadOptions = getUploadOptions?.();
          if (!uploadOptions?.uploadFile) {
            return false;
          }

          const imageFiles = files.filter((file) =>
            FileHelper.isImage(FileHelper.withContentType(file).type)
          );
          if (imageFiles.length === 0) {
            return false;
          }

          event.preventDefault();
          event.stopPropagation();
          stopCapturingUndo(view.state);

          void insertFiles(view, event, slot.insertPos, imageFiles, {
            ...uploadOptions,
            attrs: {
              ...uploadOptions.attrs,
              layoutClass: slot.rowLayoutClass,
            },
          });
          return true;
        },
      },
    },
  });
}
