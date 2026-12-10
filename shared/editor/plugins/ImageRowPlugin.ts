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
import { contentWidth } from "../lib/contentWidth";
import { getEventTargetElement } from "../lib/eventTarget";
import FileHelper from "../lib/FileHelper";
import {
  DEFAULT_IMAGE_ROW_PAGE_WIDTH,
  fitRowImageWidths,
  getCenteredImageRow,
  isCenteredImage,
} from "../lib/imageRow";
import { isLocalDocChange } from "../lib/multiplayer";
import uploadPlaceholder from "../lib/uploadPlaceholder";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";

export type ImageRowDropSide = "left" | "right";

interface ImageRowDropTarget {
  imagePos: number;
  imageSize: number;
  side: ImageRowDropSide;
}

interface DraggingRowState {
  pos: number;
  size: number;
}

interface ImageRowPluginState {
  dropTarget: ImageRowDropTarget | null;
  draggingRow: DraggingRowState | null;
}

interface ImageRowPluginMeta {
  dropTarget?: ImageRowDropTarget | null;
  draggingRow?: DraggingRowState | null;
  skipNormalize?: boolean;
}

export const imageRowPluginKey = new PluginKey<ImageRowPluginState>(
  "image-row"
);

/**
 * Checks whether a slice consists solely of inline image nodes (not wrapped in
 * a block node such as a paragraph).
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
 * Checks whether a paragraph contains at least one centered image.
 *
 * @param paragraph the paragraph node to inspect.
 * @returns true when any child is a centered image.
 */
function hasCenteredImage(paragraph: ProsemirrorNode): boolean {
  let found = false;
  paragraph.forEach((child) => {
    if (!found && isCenteredImage(child)) {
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
 * Resolves a hovered DOM element inside a centered image to its ProseMirror
 * position, node, and drop side ("left" or "right") for external file drops.
 *
 * @param view the editor view.
 * @param event the drag event.
 * @returns the drop target metadata, or null if not over a centered image.
 */
function findCenteredImageDropTarget(
  view: EditorView,
  event: DragEvent
): (ImageRowDropTarget & { node: ProsemirrorNode }) | null {
  const targetElement = getEventTargetElement(event);
  if (!targetElement) {
    return null;
  }

  const componentImage = targetElement.closest(".component-image");
  if (!componentImage || !view.dom.contains(componentImage)) {
    return null;
  }

  const resolved = resolveComponentImage(view, componentImage);
  if (!resolved || !isCenteredImage(resolved.node)) {
    return null;
  }

  // Only allow rows inside paragraphs.
  const $pos = view.state.doc.resolve(resolved.imagePos);
  if ($pos.parent.type.name !== "paragraph") {
    return null;
  }

  const wrapper =
    componentImage.querySelector(`.${EditorStyleHelper.imageWrapper}`) ??
    componentImage;
  const rect = wrapper.getBoundingClientRect();
  const side: ImageRowDropSide =
    event.clientX < rect.left + rect.width / 2 ? "left" : "right";

  return {
    imagePos: resolved.imagePos,
    imageSize: resolved.node.nodeSize,
    side,
    node: resolved.node,
  };
}

/**
 * Checks whether a drop target matches an existing drop target.
 *
 * @param a first target.
 * @param b second target.
 * @returns true when both targets refer to the same image and side.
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
    a.imagePos === b.imagePos &&
    a.imageSize === b.imageSize &&
    a.side === b.side
  );
}

/**
 * Builds decorations for all centered image rows, any dragged row source, and
 * any active external-file drop target.
 *
 * @param state the current editor state.
 * @param pluginState the current image row plugin state.
 * @returns a DecorationSet containing paragraph and drop-indicator decorations.
 */
function buildImageRowDecorations(
  state: EditorState,
  pluginState: ImageRowPluginState | undefined
): DecorationSet {
  const decorations: Decoration[] = [];
  const placeholderDecorations = uploadPlaceholder.getState(state)?.decorations;
  const dropTarget = pluginState?.dropTarget ?? null;
  const draggingRow = pluginState?.draggingRow ?? null;

  state.doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") {
      return true;
    }

    const row = getCenteredImageRow(node, pos);
    if (row) {
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: "image-row",
        })
      );
      return false;
    }

    // Also treat a paragraph with one centered image plus an uploading image
    // placeholder as an image row so the preview renders side-by-side.
    if (placeholderDecorations && node.childCount >= 1) {
      let centeredCount = 0;
      let onlyImagesOrSpace = true;

      node.forEach((child) => {
        if (isCenteredImage(child)) {
          centeredCount += 1;
        } else if (!(child.isText && /^\s*$/.test(child.text ?? ""))) {
          onlyImagesOrSpace = false;
        }
      });

      if (onlyImagesOrSpace && centeredCount === 1) {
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
              class: "image-row",
            })
          );
        }
      }
    }

    return false;
  });

  if (draggingRow) {
    const node = state.doc.nodeAt(draggingRow.pos);
    if (node) {
      decorations.push(
        Decoration.node(draggingRow.pos, draggingRow.pos + node.nodeSize, {
          class: EditorStyleHelper.draggingSource,
        })
      );
    }
  }

  if (dropTarget) {
    const node = state.doc.nodeAt(dropTarget.imagePos);
    if (node && isCenteredImage(node)) {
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
 * ProseMirror plugin that manages centered multi-image rows:
 * - Decorates paragraphs containing 2+ centered images with `.image-row`.
 * - Normalizes image widths in centered rows so their combined width + gaps
 *   never exceeds the editor page width.
 * - Escapes invalid TextSelections that land inside an `image` atom so typing
 *   and pressing Enter never split or duplicate images.
 * - Converts dragging any image in a centered row into dragging the whole row
 *   as a block, while still supporting dropping external OS image files onto
 *   the left or right edge of any centered image to add them to the row.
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

  const clearDraggingRow = (view: EditorView) => {
    view.dom.classList.remove("dragging");
    if (imageRowPluginKey.getState(view.state)?.draggingRow) {
      view.dispatch(
        view.state.tr
          .setMeta(imageRowPluginKey, {
            draggingRow: null,
            skipNormalize: true,
          } satisfies ImageRowPluginMeta)
          .setMeta("addToHistory", false)
      );
    }
  };

  return new Plugin<ImageRowPluginState>({
    key: imageRowPluginKey,
    state: {
      init: (): ImageRowPluginState => ({
        dropTarget: null,
        draggingRow: null,
      }),
      apply: (tr, value): ImageRowPluginState => {
        const meta = tr.getMeta(imageRowPluginKey) as
          | ImageRowPluginMeta
          | undefined;

        let dropTarget = value.dropTarget;
        let draggingRow = value.draggingRow;

        if (meta && "dropTarget" in meta) {
          dropTarget = meta.dropTarget ?? null;
        } else if (tr.docChanged && dropTarget) {
          dropTarget = null;
        }

        if (meta && "draggingRow" in meta) {
          draggingRow = meta.draggingRow ?? null;
        } else if (draggingRow && tr.docChanged) {
          const newPos = tr.mapping.map(draggingRow.pos);
          const node = tr.doc.nodeAt(newPos);
          draggingRow = node ? { pos: newPos, size: node.nodeSize } : null;
        }

        if (
          dropTarget === value.dropTarget &&
          draggingRow === value.draggingRow
        ) {
          return value;
        }

        return { dropTarget, draggingRow };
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

      // Clean up after dropping a whole dragged row, collapsing the paragraph
      // NodeSelection so the formatting toolbar does not stay stuck open.
      const isDrop = transactions.some(
        (transaction) => transaction.getMeta("uiEvent") === "drop"
      );
      if (isDrop && imageRowPluginKey.getState(oldState)?.draggingRow) {
        const $end = newState.doc.resolve(newState.selection.to);
        const collapsed =
          Selection.findFrom($end, -1, true) ??
          Selection.findFrom($end, 1, true);
        if (collapsed) {
          tr.setSelection(collapsed);
        }
        tr.setMeta(imageRowPluginKey, {
          draggingRow: null,
          skipNormalize: true,
        } satisfies ImageRowPluginMeta);
        modified = true;
      }

      // Normalize oversized centered rows on local document changes.
      const hasLocalDocChange = transactions.some(
        (transaction) =>
          isLocalDocChange(transaction, newState) &&
          !(
            transaction.getMeta(imageRowPluginKey) as
              | ImageRowPluginMeta
              | undefined
          )?.skipNormalize
      );

      if (hasLocalDocChange) {
        newState.doc.descendants((node, pos) => {
          if (node.type.name !== "paragraph") {
            return true;
          }

          const row = getCenteredImageRow(node, pos);
          if (!row) {
            return false;
          }

          const adjusted = fitRowImageWidths(
            row.map((item) => ({
              width: item.node.attrs.width,
              height: item.node.attrs.height,
            })),
            measuredPageWidth
          );

          if (!adjusted) {
            return false;
          }

          row.forEach((item, index) => {
            const next = adjusted[index];
            if (
              item.node.attrs.width !== next.width ||
              item.node.attrs.height !== next.height
            ) {
              modified = true;
              docNormalized = true;
              tr.setNodeMarkup(item.pos, undefined, {
                ...item.node.attrs,
                width: next.width,
                height: next.height,
              });
            }
          });

          return false;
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

      return tr.setMeta("addToHistory", false);
    },
    props: {
      decorations: (state) =>
        buildImageRowDecorations(state, imageRowPluginKey.getState(state)),
      handleDrop: (view, event, slice, moved) => {
        if (!view.editable || !view.dragging) {
          return false;
        }

        // Prevent dropping dragged standalone inline image(s) directly inside
        // a centered image paragraph; place them in their own paragraph above
        // or below instead so rows are only assembled via `+` or OS file drops.
        const inlineImages = extractInlineImages(slice);
        if (!inlineImages) {
          return false;
        }

        const coords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        if (!coords) {
          return false;
        }

        const { state } = view;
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
          !hasCenteredImage($mouse.node(paragraphDepth))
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

        const sourceSelection =
          (view.dragging &&
          "node" in view.dragging &&
          view.dragging.node instanceof Selection
            ? view.dragging.node
            : null) ?? state.selection;

        if (
          moved &&
          sourceSelection.from >= targetParagraphPos &&
          sourceSelection.to <= targetParagraphEnd
        ) {
          return true;
        }

        const tr = state.tr;
        if (moved) {
          const $sourceFrom = state.doc.resolve(sourceSelection.from);
          const sourceParent = $sourceFrom.parent;
          const sourceParentPos =
            $sourceFrom.depth >= 1 ? $sourceFrom.before() : -1;

          if (
            sourceParent.type.name === "paragraph" &&
            sourceParentPos !== -1 &&
            sourceParentPos !== targetParagraphPos &&
            sourceSelection.from === sourceParentPos + 1 &&
            sourceSelection.to === sourceParentPos + sourceParent.nodeSize - 1
          ) {
            tr.delete(sourceParentPos, sourceParentPos + sourceParent.nodeSize);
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
        tr.setSelection(NodeSelection.create(tr.doc, mappedInsertPos + 1));
        view.focus();
        view.dispatch(tr.setMeta("uiEvent", "drop").scrollIntoView());
        return true;
      },
      handleDOMEvents: {
        dragstart: (view, event) => {
          if (!view.editable || !event.dataTransfer) {
            return false;
          }

          const targetElement = getEventTargetElement(event);
          if (!targetElement) {
            return false;
          }

          const componentImage = targetElement.closest(".component-image");
          if (!componentImage || !view.dom.contains(componentImage)) {
            return false;
          }

          const resolved = resolveComponentImage(view, componentImage);
          if (!resolved) {
            return false;
          }

          const $pos = view.state.doc.resolve(resolved.imagePos);
          if ($pos.depth < 1 || $pos.parent.type.name !== "paragraph") {
            return false;
          }

          const rowPos = $pos.before();
          const row = getCenteredImageRow($pos.parent, rowPos);
          if (!row) {
            return false;
          }

          // Dragging any image inside a centered row drags the entire row as a
          // block so individual images are reordered via the toolbar arrows.
          const rowElement = view.nodeDOM(rowPos);
          if (rowElement instanceof HTMLElement) {
            const rect = rowElement.getBoundingClientRect();
            event.dataTransfer.setDragImage(
              rowElement,
              event.clientX - rect.left,
              event.clientY - rect.top
            );
          }

          event.dataTransfer.clearData();
          event.dataTransfer.effectAllowed = "copyMove";

          const rowSelection = NodeSelection.create(view.state.doc, rowPos);
          const slice = rowSelection.content();
          const { dom, text } = view.serializeForClipboard(slice);
          event.dataTransfer.setData("text/html", dom.innerHTML);
          event.dataTransfer.setData("text/plain", text);

          const dragging: {
            slice: typeof slice;
            move: boolean;
            node: NodeSelection;
          } = {
            slice,
            move: !event.ctrlKey,
            node: rowSelection,
          };
          view.dragging = dragging;
          view.dom.classList.add("dragging");

          view.dispatch(
            view.state.tr
              .setSelection(rowSelection)
              .setMeta(imageRowPluginKey, {
                draggingRow: { pos: rowPos, size: $pos.parent.nodeSize },
                dropTarget: null,
                skipNormalize: true,
              } satisfies ImageRowPluginMeta)
              .setMeta("addToHistory", false)
          );

          return true;
        },
        dragover: (view, event) => {
          if (!view.editable) {
            return false;
          }

          // Only show side-drop targets when dragging external OS files to add
          // new images to a centered row, never for internal editor drags.
          const hasFiles =
            !view.dragging && !!event.dataTransfer?.types?.includes("Files");

          if (!hasFiles) {
            updateDropTarget(view, null);
            return false;
          }

          const target = findCenteredImageDropTarget(view, event);
          if (!target) {
            updateDropTarget(view, null);
            return false;
          }

          event.preventDefault();
          updateDropTarget(view, {
            imagePos: target.imagePos,
            imageSize: target.imageSize,
            side: target.side,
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
          clearDraggingRow(view);
          return false;
        },
        drop: (view, event) => {
          updateDropTarget(view, null);

          if (!view.editable) {
            return false;
          }

          // Let internal editor drags (including whole-row drags) flow through
          // ProseMirror's drop pipeline.
          if (view.dragging) {
            view.dom.classList.remove("dragging");
            return false;
          }

          const target = findCenteredImageDropTarget(view, event);
          if (!target) {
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

          const insertPos =
            target.side === "left"
              ? target.imagePos
              : target.imagePos + target.imageSize;

          event.preventDefault();
          event.stopPropagation();

          void insertFiles(view, event, insertPos, imageFiles, {
            ...uploadOptions,
            attrs: {
              ...uploadOptions.attrs,
              layoutClass: null,
            },
          });
          return true;
        },
      },
    },
  });
}
