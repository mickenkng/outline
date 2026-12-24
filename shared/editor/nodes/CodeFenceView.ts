import { t } from "i18next";
import { DOMSerializer, type Node as ProsemirrorNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import type {
  Decoration,
  EditorView,
  NodeView,
  ViewMutationRecord,
} from "prosemirror-view";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";

export const CODE_BLOCK_EDIT_TITLE_EVENT = "code-block-edit-title";

/**
 * Custom NodeView for code blocks that renders an optional filename/title
 * header, an edit-mode badge for reading-mode collapse settings, and a toggle
 * button to collapse and expand blocks.
 */
export class CodeFenceView implements NodeView {
  public dom: HTMLElement;
  public contentDOM: HTMLElement;

  private node: ProsemirrorNode;
  private view: EditorView;
  private getPos: () => number | undefined;
  private header: HTMLDivElement;
  private titleInput: HTMLInputElement;
  private titleText: HTMLSpanElement;
  private collapseBadge: HTMLSpanElement;
  private toggle: HTMLDivElement;
  private button: HTMLButtonElement;
  private readOnly: boolean;
  private isEditingTitle = false;
  private titleBeforeEdit: string | null = null;

  constructor(
    node: ProsemirrorNode,
    view: EditorView,
    getPos: () => number | undefined,
    decorations: readonly Decoration[]
  ) {
    const spec = node.type.spec.toDOM?.(node);
    if (!spec) {
      throw new Error(`Missing toDOM for ${node.type.name}`);
    }

    const { dom, contentDOM } = DOMSerializer.renderSpec(document, spec);
    if (!(dom instanceof HTMLElement) || !contentDOM) {
      throw new Error(`Invalid toDOM for ${node.type.name}`);
    }

    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.dom = dom;
    this.contentDOM = contentDOM;
    this.readOnly = this.resolveReadOnly(decorations);

    // Replace any static header emitted by toDOM with the interactive header.
    this.dom
      .querySelectorAll(`:scope > .${EditorStyleHelper.codeBlockHeader}`)
      .forEach((el) => el.remove());

    this.header = document.createElement("div");
    this.header.className = EditorStyleHelper.codeBlockHeader;
    this.header.contentEditable = "false";

    this.titleInput = document.createElement("input");
    this.titleInput.type = "text";
    this.titleInput.className = EditorStyleHelper.codeBlockTitleInput;
    this.titleInput.placeholder = t("Add title…");
    this.titleInput.setAttribute("aria-label", t("Code block title"));
    this.titleInput.spellcheck = false;
    this.titleInput.autocomplete = "off";

    this.titleText = document.createElement("span");
    this.titleText.className = EditorStyleHelper.codeBlockTitle;

    this.collapseBadge = document.createElement("span");
    this.collapseBadge.className = EditorStyleHelper.codeBlockBadge;

    this.header.appendChild(this.titleInput);
    this.header.appendChild(this.titleText);
    this.header.appendChild(this.collapseBadge);
    this.dom.insertBefore(this.header, this.dom.firstChild);

    this.toggle = document.createElement("div");
    this.toggle.className = EditorStyleHelper.codeBlockToggle;
    this.toggle.contentEditable = "false";

    this.button = document.createElement("button");
    this.button.type = "button";
    this.toggle.appendChild(this.button);
    this.dom.appendChild(this.toggle);

    this.dom.addEventListener(
      CODE_BLOCK_EDIT_TITLE_EVENT,
      this.handleEditTitleEvent
    );
    this.header.addEventListener("mousedown", this.handleHeaderMouseDown);
    this.titleInput.addEventListener("focus", this.handleTitleFocus);
    this.titleInput.addEventListener("input", this.handleTitleInput);
    this.titleInput.addEventListener("blur", this.handleTitleBlur);
    this.titleInput.addEventListener("keydown", this.handleTitleKeyDown);

    this.syncAttributes();
    this.syncHeader();
    this.syncToggle(decorations);
  }

  public update(node: ProsemirrorNode, decorations: readonly Decoration[]) {
    if (
      node.type !== this.node.type ||
      node.attrs.language !== this.node.attrs.language
    ) {
      return false;
    }

    this.node = node;
    this.readOnly = this.resolveReadOnly(decorations);

    if (this.readOnly) {
      this.isEditingTitle = false;
    }

    this.syncAttributes();
    this.syncHeader();
    this.syncToggle(decorations);
    return true;
  }

  public stopEvent(event: Event) {
    return event.target instanceof Node && this.header.contains(event.target);
  }

  public ignoreMutation(mutation: ViewMutationRecord) {
    if (mutation.type === "attributes" && mutation.target === this.dom) {
      return true;
    }

    return (
      this.toggle.contains(mutation.target) ||
      this.header.contains(mutation.target)
    );
  }

  public destroy() {
    this.dom.removeEventListener(
      CODE_BLOCK_EDIT_TITLE_EVENT,
      this.handleEditTitleEvent
    );
    this.header.removeEventListener("mousedown", this.handleHeaderMouseDown);
    this.titleInput.removeEventListener("focus", this.handleTitleFocus);
    this.titleInput.removeEventListener("input", this.handleTitleInput);
    this.titleInput.removeEventListener("blur", this.handleTitleBlur);
    this.titleInput.removeEventListener("keydown", this.handleTitleKeyDown);
  }

  private resolveReadOnly(decorations: readonly Decoration[]): boolean {
    const decoration = decorations.find(
      (d) => typeof d.spec.readOnly === "boolean"
    );
    if (decoration) {
      return Boolean(decoration.spec.readOnly);
    }

    return !this.view.editable;
  }

  private syncAttributes() {
    this.dom.classList.toggle("with-line-wrap", Boolean(this.node.attrs.wrap));

    const title = this.getTitle();
    if (title) {
      this.dom.dataset.title = title;
    } else {
      delete this.dom.dataset.title;
    }

    if (typeof this.node.attrs.collapsed === "boolean") {
      this.dom.dataset.collapsed = String(this.node.attrs.collapsed);
    } else {
      delete this.dom.dataset.collapsed;
    }
  }

  private getTitle(): string | null {
    return typeof this.node.attrs.title === "string" &&
      this.node.attrs.title.length > 0
      ? this.node.attrs.title
      : null;
  }

  private syncHeader() {
    const title = this.getTitle();

    if (this.readOnly) {
      this.titleInput.style.display = "none";
      this.collapseBadge.style.display = "none";

      if (title) {
        this.titleText.textContent = title;
        this.titleText.style.display = "";
        this.header.style.display = "";
        this.dom.classList.add(EditorStyleHelper.codeBlockWithHeader);
      } else {
        this.titleText.textContent = "";
        this.titleText.style.display = "none";
        this.header.style.display = "none";
        this.dom.classList.remove(EditorStyleHelper.codeBlockWithHeader);
      }
      return;
    }

    this.titleText.style.display = "none";

    const collapsed = this.node.attrs.collapsed;
    const hasBadge = typeof collapsed === "boolean";
    if (hasBadge) {
      this.collapseBadge.textContent = collapsed
        ? t("Collapsed in reading mode")
        : t("Expanded in reading mode");
      this.collapseBadge.style.display = "";
    } else {
      this.collapseBadge.textContent = "";
      this.collapseBadge.style.display = "none";
    }

    const showInput = Boolean(title) || this.isEditingTitle;
    this.titleInput.style.display = showInput ? "" : "none";

    if (document.activeElement !== this.titleInput) {
      this.titleInput.value = title ?? "";
    }

    const showHeader = showInput || hasBadge;
    this.header.style.display = showHeader ? "" : "none";
    this.dom.classList.toggle(
      EditorStyleHelper.codeBlockWithHeader,
      showHeader
    );
  }

  /**
   * Show the toggle on collapsible blocks with a label for the current state.
   *
   * @param decorations - the outer decorations of the node.
   */
  private syncToggle(decorations: readonly Decoration[]) {
    const decoration = decorations.find((d) => d.spec.collapsible);
    this.toggle.style.display = decoration ? "" : "none";
    this.button.textContent = decoration?.spec.collapsed
      ? t("Expand")
      : t("Collapse");
  }

  private startEditingTitle(selectAll = false) {
    if (this.readOnly) {
      return;
    }

    this.isEditingTitle = true;
    this.titleBeforeEdit = this.getTitle();
    this.syncHeader();
    this.titleInput.focus();

    if (selectAll) {
      this.titleInput.select();
    }
  }

  private commitTitle(nextTitle: string | null) {
    if (this.readOnly) {
      return;
    }

    const pos = this.getPos();
    if (typeof pos !== "number") {
      return;
    }

    const currentNode = this.view.state.doc.nodeAt(pos);
    if (!currentNode || currentNode.type !== this.node.type) {
      return;
    }

    const currentTitle =
      typeof currentNode.attrs.title === "string" &&
      currentNode.attrs.title.length > 0
        ? currentNode.attrs.title
        : null;

    if (currentTitle === nextTitle) {
      return;
    }

    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...currentNode.attrs,
        title: nextTitle,
      })
    );
  }

  private focusCodeContent() {
    const pos = this.getPos();
    if (typeof pos !== "number") {
      this.view.focus();
      return;
    }

    const node = this.view.state.doc.nodeAt(pos);
    if (node) {
      const targetPos = Math.min(pos + 1, this.view.state.doc.content.size);
      this.view.dispatch(
        this.view.state.tr.setSelection(
          TextSelection.create(this.view.state.doc, targetPos)
        )
      );
    }

    this.view.focus();
  }

  private handleEditTitleEvent = () => {
    this.startEditingTitle(true);
  };

  private handleHeaderMouseDown = (event: MouseEvent) => {
    if (this.readOnly || event.target === this.titleInput) {
      return;
    }

    event.preventDefault();
    this.startEditingTitle(false);
  };

  private handleTitleFocus = () => {
    this.isEditingTitle = true;
    this.titleBeforeEdit = this.getTitle();
    this.syncHeader();
  };

  private handleTitleInput = () => {
    const sanitized = this.titleInput.value.replace(/[\r\n]/g, "");
    this.commitTitle(sanitized.length > 0 ? sanitized : null);
  };

  private handleTitleBlur = () => {
    const trimmed = this.titleInput.value.replace(/[\r\n]/g, "").trim();
    const nextTitle = trimmed.length > 0 ? trimmed : null;
    this.titleInput.value = nextTitle ?? "";
    this.isEditingTitle = false;
    this.commitTitle(nextTitle);
    this.syncHeader();
  };

  private handleTitleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();

      const trimmed = this.titleInput.value.replace(/[\r\n]/g, "").trim();
      const nextTitle = trimmed.length > 0 ? trimmed : null;
      this.titleInput.value = nextTitle ?? "";
      this.isEditingTitle = false;
      this.commitTitle(nextTitle);
      this.titleInput.blur();
      this.focusCodeContent();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();

      const reverted = this.titleBeforeEdit;
      this.titleInput.value = reverted ?? "";
      this.isEditingTitle = false;
      this.commitTitle(reverted);
      this.titleInput.blur();
      this.focusCodeContent();
    }
  };
}
