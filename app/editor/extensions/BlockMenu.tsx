import { t } from "i18next";
import { action, observable } from "mobx";
import { PlusIcon } from "outline-icons";
import type { Node } from "prosemirror-model";
import { Plugin, TextSelection } from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";
import { createRoot } from "react-dom/client";
import { getEventTargetElement } from "@shared/editor/lib/eventTarget";
import type { WidgetProps } from "@shared/editor/lib/Extension";
import { PlaceholderPlugin } from "@shared/editor/plugins/PlaceholderPlugin";
import { findParentNode } from "@shared/editor/queries/findParentNode";
import { getMarkRange } from "@shared/editor/queries/getMarkRange";
import { EditorStyleHelper } from "@shared/editor/styles/EditorStyleHelper";
import { isMobile } from "@shared/utils/browser";
import Suggestion from "~/editor/extensions/Suggestion";
import BlockMenu from "../components/BlockMenu";

export interface BlockMenuContextMenuOptions {
  /** Whether a non-empty selection or conflicting menu was active when the right-click started. */
  blockedOnPointerDown?: boolean;
  /** Pointer type recorded on pointerdown (e.g. "mouse", "touch", "pen"). */
  pointerType?: string;
}

interface AnchorState {
  position: { x: number; y: number } | null;
}

const excludedContextMenuTargetSelector = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "img",
  "video",
  "audio",
  "iframe",
  "svg",
  "canvas",
  "pre",
  "code",
  "hr",
  "[contenteditable='false']",
  "[role='button']",
  ".component-attachment",
  ".ProseMirror-widget",
  ".column-resize-handle",
  ".block-menu-trigger",
  `.${EditorStyleHelper.tableGrip}`,
  `.${EditorStyleHelper.tableGripRow}`,
  `.${EditorStyleHelper.tableGripColumn}`,
  `.${EditorStyleHelper.tableAddRow}`,
  `.${EditorStyleHelper.tableAddColumn}`,
  `.${EditorStyleHelper.tableFilterButton}`,
  `.${EditorStyleHelper.tableFilterBar}`,
  `.${EditorStyleHelper.mermaidDiagram}`,
  `.${EditorStyleHelper.codeBlock}`,
  `.${EditorStyleHelper.imageWrapper}`,
  `.${EditorStyleHelper.videoWrapper}`,
  `.${EditorStyleHelper.pdfWrapper}`,
].join(", ");

export interface BlockMenuContextMenuView extends Pick<
  EditorView,
  "state" | "editable" | "composing" | "dom"
> {
  posAtCoords: (coords: {
    left: number;
    top: number;
  }) => { pos: number; inside: number } | null;
}

/**
 * Determine whether a `contextmenu` event inside the editor should open the
 * Outline block menu instead of the native browser context menu.
 *
 * @param view the ProseMirror editor view.
 * @param event the DOM contextmenu mouse event.
 * @param options optional pointer-down context captured before the contextmenu event.
 * @return the target document position to place the cursor, or `null` if the browser menu should open.
 */
export function getBlockMenuContextMenuPos(
  view: BlockMenuContextMenuView,
  event: MouseEvent,
  options: BlockMenuContextMenuOptions = {}
): number | null {
  if (
    !view.editable ||
    event.defaultPrevented ||
    view.composing ||
    options.blockedOnPointerDown ||
    options.pointerType === "touch" ||
    isMobile()
  ) {
    return null;
  }

  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }

  if (
    document.body.classList.contains(EditorStyleHelper.tableDragging) ||
    document.body.classList.contains(EditorStyleHelper.resizeDragging)
  ) {
    return null;
  }

  const { state } = view;
  const { selection } = state;

  // Do not open the block menu when table rows/columns/cells, text, or nodes are selected.
  if (selection instanceof CellSelection || !selection.empty) {
    return null;
  }

  const target = getEventTargetElement(event);
  if (!target || !view.dom.contains(target)) {
    return null;
  }

  if (target.closest(excludedContextMenuTargetSelector)) {
    return null;
  }

  const coords = view.posAtCoords({
    left: event.clientX,
    top: event.clientY,
  });
  if (!coords) {
    return null;
  }

  const $pos = state.doc.resolve(coords.pos);

  // Match the same block types where typing "/" can open the block menu.
  if (
    $pos.parent.type.name !== "paragraph" &&
    $pos.parent.type.name !== "heading"
  ) {
    return null;
  }

  const { code_inline: codeInlineMark, link: linkMark } = state.schema.marks;
  const marksAtPos = $pos.marks();

  if (codeInlineMark && codeInlineMark.isInSet(marksAtPos)) {
    return null;
  }

  if (
    linkMark &&
    (linkMark.isInSet(marksAtPos) || getMarkRange($pos, linkMark))
  ) {
    return null;
  }

  return coords.pos;
}

export default class BlockMenuExtension extends Suggestion {
  get defaultOptions() {
    return {
      trigger: "/",
      allowSpaces: false,
      requireSearchTerm: false,
      enabledInCode: false,
      enabledInMarks: false,
    };
  }

  get name() {
    return "block-menu";
  }

  get plugins() {
    const button = document.createElement("button");
    button.className = "block-menu-trigger";
    button.type = "button";
    createRoot(button).render(<PlusIcon />);

    let blockedOnPointerDown = false;
    let lastPointerType: string | undefined;

    return [
      ...super.plugins,
      new Plugin({
        view: (view) => {
          const handlePointerDown = (event: PointerEvent) => {
            lastPointerType = event.pointerType;

            if (event.button !== 2) {
              blockedOnPointerDown = false;
              return;
            }

            // Capture selection/menu state before Radix or ProseMirror dismisses
            // active table row/column/cell selections on pointerdown.
            const { selection } = view.state;
            const isOtherSuggestionMenuOpen =
              this.editor.extensions.extensions.some(
                (ext) => ext !== this && ext instanceof Suggestion && ext.isOpen
              );

            blockedOnPointerDown =
              selection instanceof CellSelection ||
              !selection.empty ||
              isOtherSuggestionMenuOpen;
          };

          window.addEventListener("pointerdown", handlePointerDown, {
            capture: true,
          });

          return {
            destroy: () => {
              window.removeEventListener("pointerdown", handlePointerDown, {
                capture: true,
              });
            },
          };
        },
        props: {
          handleDOMEvents: {
            contextmenu: (view, event) => {
              const targetPos = getBlockMenuContextMenuPos(view, event, {
                blockedOnPointerDown,
                pointerType: lastPointerType,
              });
              blockedOnPointerDown = false;

              if (targetPos === null) {
                return false;
              }

              event.preventDefault();

              const nextSelection = TextSelection.near(
                view.state.doc.resolve(targetPos)
              );
              if (!view.state.selection.eq(nextSelection)) {
                view.dispatch(view.state.tr.setSelection(nextSelection));
              }
              view.focus();

              this.openAtPoint(event.clientX, event.clientY);
              return true;
            },
          },
          decorations: (state) => {
            const parent = findParentNode(
              (node) => node.type.name === "paragraph"
            )(state.selection);

            if (!parent) {
              return;
            }

            const isTopLevel = state.selection.$from.depth === 1;
            if (!isTopLevel) {
              return;
            }

            const decorations: Decoration[] = [];
            const isEmptyNode = parent && parent.node.content.size === 0;

            if (isEmptyNode) {
              decorations.push(
                Decoration.widget(
                  parent.pos,
                  () => {
                    button.onclick = action(() => {
                      this.anchorState.position = null;
                      this.state.query = "";
                      this.state.trigger = null;
                      this.state.triggerPos = null;
                      this.state.open = true;
                    });
                    return button;
                  },
                  {
                    key: "block-trigger",
                  }
                )
              );
            }

            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
      new PlaceholderPlugin({
        scope: "selection",
        placeholders: [
          {
            condition: ({ node, state }) =>
              node.childCount === 0 && hasText(state.doc),
            text: `${t("Type '/' to insert")}…`,
          },
          {
            condition: ({ node }) =>
              node.textContent === "/" && node.firstChild?.marks.length === 0,
            text: `  ${t("Keep typing to filter")}…`,
          },
        ],
      }),
    ];
  }

  widget = ({ rtl }: WidgetProps) => {
    const { props } = this.editor;

    return (
      <BlockMenu
        rtl={rtl}
        trigger={this.options.trigger}
        isActive={this.state.open}
        search={this.state.query}
        clearTrigger={this.state.trigger !== null}
        anchorPosition={
          this.state.trigger === null ? this.anchorState.position : null
        }
        onClose={this.handleClose}
        uploadFile={props.uploadFile}
        onFileUploadStart={props.onFileUploadStart}
        onFileUploadStop={props.onFileUploadStop}
        embeds={props.embeds}
      />
    );
  };

  private anchorState: AnchorState = observable({
    position: null,
  });

  private openAtPoint = action((x: number, y: number) => {
    this.anchorState.position = { x, y };
    this.state.query = "";
    this.state.trigger = null;
    this.state.triggerPos = null;
    this.state.open = true;
  });

  private handleClose = action((insertNewLine: boolean) => {
    const { view } = this.editor;

    if (insertNewLine) {
      const transaction = view.state.tr.split(view.state.selection.to);
      view.dispatch(transaction);
      view.focus();
    }

    this.anchorState.position = null;
    this.state.open = false;
  });
}

/** Checks for text, including leaf text, without building the whole document string. */
function hasText(node: Node): boolean {
  if (node.isText) {
    return !!node.text;
  }
  if (node.isLeaf) {
    return !!node.type.spec.leafText?.(node);
  }
  return node.content.content.some(hasText);
}
