import { t } from "i18next";
import type Token from "markdown-it/lib/token.mjs";
import { InputRule } from "prosemirror-inputrules";
import type {
  Node as ProsemirrorNode,
  NodeSpec,
  NodeType,
} from "prosemirror-model";
import type { Command } from "prosemirror-state";
import { NodeSelection, Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import * as React from "react";
import { getEventFiles } from "../../utils/files";
import { sanitizeImageSrc, sanitizeUrl } from "../../utils/urls";
import { AttachmentValidation } from "../../validations";
import insertFiles from "../commands/insertFiles";
import Caption from "../components/Caption";
import ImageComponent, {
  imageClassName,
  isInlineImageIcon,
} from "../components/Image";
import { contentWidth } from "../lib/contentWidth";
import {
  DEFAULT_IMAGE_ROW_PAGE_WIDTH,
  fitRowImageWidths,
  getImageRow,
  isWrapLayout,
} from "../lib/imageRow";
import type { MarkdownSerializerState } from "../lib/markdown/serializer";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import type { ComponentProps, NodeAttrMark } from "../types";
import SimpleImage from "./SimpleImage";
import { LightboxImageFactory } from "../lib/Lightbox";
import { ImageSource } from "../lib/FileHelper";
import { DiagramPlaceholder } from "../components/DiagramPlaceholder";
import type { CommentAnchor } from "../commands/comment";
import { addComment, addDraftCommentAnchor } from "../commands/comment";
import { addLink } from "../commands/link";
import { commentedImagePlugin } from "../plugins/CommentedImagePlugin";
import { imageRowPlugin, imageRowPluginKey } from "../plugins/ImageRowPlugin";

const imageSizeRegex = /\s=(\d+)?x(\d+)?$/;

const imageLayoutTokenRegex =
  /(?:^|\s)(right-50|left-50|full-width|block-left|block-right)(?=\s|$)/;

const imageNoShadowTokenRegex = /(?:^|\s)no-shadow(?=\s|$)/;

const domLayoutClassRegex =
  /\bimage-(right-50|left-50|full-width|block-left|block-right)\b/;

// Token that encodes the image `source` attribute inside the markdown title.
// The title already carries layoutClass and size; this prefix is stripped on
// parse so the embed type survives the API markdown round-trip.
const SOURCE_TOKEN_PREFIX = "source=";

type TitleAttributes = {
  layoutClass?: string;
  title?: string;
  width?: number;
  height?: number;
  source?: string;
  shadow?: boolean;
};

const parseTitleAttribute = (tokenTitle: string): TitleAttributes => {
  const attributes: TitleAttributes = {
    layoutClass: undefined,
    title: undefined,
    width: undefined,
    height: undefined,
    source: undefined,
    shadow: true,
  };
  if (!tokenTitle) {
    return attributes;
  }

  // Extract a leading "source=<value>" token before layout/size parsing.
  const sourceMatch = tokenTitle.match(
    new RegExp(`^\\s*${SOURCE_TOKEN_PREFIX}(\\S+)\\s*`)
  );
  if (sourceMatch) {
    attributes.source = sourceMatch[1];
    tokenTitle = tokenTitle.replace(sourceMatch[0], "");
  }

  const sizeMatch = tokenTitle.match(imageSizeRegex);
  if (sizeMatch) {
    attributes.width = sizeMatch[1] ? parseInt(sizeMatch[1], 10) : undefined;
    attributes.height = sizeMatch[2] ? parseInt(sizeMatch[2], 10) : undefined;
    tokenTitle = tokenTitle.replace(imageSizeRegex, "");
  }

  const layoutMatch = tokenTitle.match(imageLayoutTokenRegex);
  if (layoutMatch) {
    attributes.layoutClass = layoutMatch[1];
    tokenTitle = tokenTitle.replace(layoutMatch[0], " ").trim();
  }

  const noShadowMatch = tokenTitle.match(imageNoShadowTokenRegex);
  if (noShadowMatch) {
    attributes.shadow = false;
    tokenTitle = tokenTitle.replace(noShadowMatch[0], " ").trim();
  }

  attributes.title = tokenTitle || undefined;

  return attributes;
};

export const downloadImageNode = async (
  node: ProsemirrorNode,
  cache?: RequestCache
) => {
  try {
    const image = await fetch(node.attrs.src, {
      cache,
    });
    const imageBlob = await image.blob();
    const imageURL = URL.createObjectURL(imageBlob);
    const extension = imageBlob.type.split(/\/|\+/g)[1];
    const potentialName = node.attrs.alt || "image";

    // create a temporary link node and click it with our image data
    const link = document.createElement("a");
    link.href = imageURL;
    link.download = `${potentialName}.${extension}`;
    document.body.appendChild(link);
    link.click();

    // cleanup
    document.body.removeChild(link);
  } catch {
    if (cache !== "reload") {
      await downloadImageNode(node, "reload");
    } else {
      window.open(sanitizeImageSrc(node.attrs.src), "_blank");
    }
  }
};

/**
 * Find the editable caption element of the currently NodeSelected image, if any.
 *
 * @param view - the active editor view.
 * @returns the caption element, or null when no editable image with a caption is selected.
 */
function findSelectedImageCaption(view: EditorView): HTMLElement | null {
  if (!view.editable) {
    return null;
  }

  const { selection } = view.state;
  if (
    !(selection instanceof NodeSelection) ||
    selection.node.type.name !== "image"
  ) {
    return null;
  }

  const nodeDom = view.nodeDOM(selection.from);
  if (!(nodeDom instanceof HTMLElement)) {
    return null;
  }

  const caption = nodeDom.querySelector<HTMLElement>(
    `.${EditorStyleHelper.imageCaption}`
  );
  if (!caption || caption.getAttribute("contenteditable") === "false") {
    return null;
  }

  return caption;
}

/**
 * Move focus to an image caption, place the caret at the end of its text, and
 * optionally insert typed text so typing on a selected image edits its caption.
 *
 * @param caption - the contentEditable caption element.
 * @param text - optional text to insert at the end of the caption.
 */
function focusCaptionAndInsertText(caption: HTMLElement, text?: string): void {
  caption.focus();

  const domSelection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(caption);
  range.collapse(false);
  domSelection?.removeAllRanges();
  domSelection?.addRange(range);

  if (!text) {
    return;
  }

  const inserted =
    typeof document.execCommand === "function" &&
    document.execCommand("insertText", false, text);

  if (!inserted) {
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    domSelection?.removeAllRanges();
    domSelection?.addRange(range);
  }
}

export default class Image extends SimpleImage {
  declare options: SimpleImage["options"] & {
    /** Whether the editor is in read-only mode. */
    readOnly?: boolean;
    /** Whether the current user has permission to edit the document. */
    canUpdate?: boolean;
    /** Callback invoked when a comment mark is created in the document. */
    onCreateCommentMark?: (
      commentId: string,
      userId: string,
      options?: { focus: boolean; anchor?: CommentAnchor }
    ) => void;
    /** Callback invoked to request that the comments sidebar be opened. */
    onOpenCommentsSidebar?: () => void;
  };

  get schema(): NodeSpec {
    return {
      inline: true,
      attrs: {
        src: {
          default: "",
          validate: "string",
        },
        width: {
          default: undefined,
        },
        height: {
          default: undefined,
        },
        alt: {
          default: null,
          validate: "string|null",
        },
        source: {
          default: null,
          validate: "string|null",
        },
        layoutClass: {
          default: null,
          validate: "string|null",
        },
        title: {
          default: null,
          validate: "string|null",
        },
        shadow: {
          default: true,
          validate: "boolean",
        },
        marks: {
          default: undefined,
        },
      },
      content: "text*",
      marks: "",
      group: "inline",
      selectable: true,
      draggable: true,
      atom: true,
      parseDOM: [
        {
          // `span` covers inline icons, which use a phrasing-content wrapper.
          tag: "div[class~=image], span[class~=image]",
          getAttrs: (dom: HTMLElement) => {
            const img = dom.getElementsByTagName("img")[0] as
              | HTMLImageElement
              | undefined;
            const src = img?.getAttribute("src");
            if (!src) {
              return false;
            }

            const className = dom.className;
            const layoutClassMatched =
              className && className.match(domLayoutClassRegex);
            const layoutClass = layoutClassMatched
              ? layoutClassMatched[1]
              : null;

            const width = img?.getAttribute("width");
            const height = img?.getAttribute("height");

            // A link wrapping the image is stored as a node attribute rather
            // than a mark, parse it back so it survives copy/paste. Sanitize
            // the href as it is rendered directly into the DOM by the view.
            const href = sanitizeUrl(img?.closest("a")?.getAttribute("href"));

            return {
              src,
              alt: img?.getAttribute("alt"),
              title: img?.getAttribute("title"),
              source: img?.getAttribute("source"),
              width: width ? parseInt(width, 10) : undefined,
              height: height ? parseInt(height, 10) : undefined,
              layoutClass,
              shadow: !dom.classList.contains("image-no-shadow"),
              marks: href ? [{ type: "link", attrs: { href } }] : undefined,
            };
          },
        },
        {
          tag: "img",
          getAttrs: (dom: HTMLImageElement) => {
            // Don't parse images from our own editor with this rule. A linked
            // image nests the <img> inside an <a>, so check ancestors too.
            if (dom.closest(".image") || dom.closest(".emoji")) {
              return false;
            }

            const src = dom.getAttribute("src");
            if (!src) {
              return false;
            }

            // First try HTML attributes
            let width = dom.getAttribute("width");
            let height = dom.getAttribute("height");

            // If no HTML attributes, try CSS styles
            if (!width && dom.style.width) {
              const styleWidth = dom.style.width;
              if (styleWidth.endsWith("px")) {
                width = styleWidth.slice(0, -2);
              }
            }
            if (!height && dom.style.height) {
              const styleHeight = dom.style.height;
              if (styleHeight.endsWith("px")) {
                height = styleHeight.slice(0, -2);
              }
            }

            return {
              src,
              alt: dom.getAttribute("alt"),
              title: dom.getAttribute("title"),
              width: width ? parseInt(width, 10) : undefined,
              height: height ? parseInt(height, 10) : undefined,
            };
          },
        },
      ],
      toDOM: (node) => {
        // Shared with the live NodeView so exported/static HTML renders small
        // images as inline icons too.
        const isInlineIcon = isInlineImageIcon({
          layoutClass: node.attrs.layoutClass,
          width: node.attrs.width,
        });
        const className = imageClassName({
          layoutClass: node.attrs.layoutClass,
          width: node.attrs.width,
          shadow: node.attrs.shadow,
        });

        // `marks` and `shadow` are not valid raw <img> HTML attributes.
        const { marks, shadow: _shadow, ...attrs } = node.attrs;
        const img = [
          "img",
          {
            ...attrs,
            src: sanitizeImageSrc(node.attrs.src),
            width: node.attrs.width,
            height: node.attrs.height,
            contentEditable: "false",
          },
        ];

        // A link applied to an image is held as a node attribute rather than a
        // mark, so it must be written into the DOM explicitly here.
        const linkHref = (marks as NodeAttrMark[] | undefined)?.find(
          (mark) => mark.type === "link"
        )?.attrs?.href;
        const href = typeof linkHref === "string" ? linkHref : undefined;

        const children = [href ? ["a", { href: sanitizeUrl(href) }, img] : img];

        // Inline icons must use a span wrapper so the browser keeps them inside
        // them inside the containing paragraph; a block `div` (or `p` caption)
        // would be forced onto its own line when the HTML is parsed.
        if (isInlineIcon) {
          return ["span", { class: className }, ...children];
        }

        if (node.attrs.alt) {
          children.push([
            "p",
            { class: EditorStyleHelper.imageCaption },
            node.attrs.alt,
          ]);
        }

        return [
          "div",
          {
            class: className,
          },
          ...children,
        ];
      },
      leafText: (node) =>
        node.attrs.alt ? `(image: ${node.attrs.alt})` : "(image)",
    };
  }

  get plugins() {
    return [
      imageRowPlugin(() => this.editor?.props),
      ...super.plugins,
      commentedImagePlugin(),
      new Plugin({
        props: {
          handleDOMEvents: {
            dragstart: (_view, event) => {
              // ProseMirror lets the browser snapshot the dragged node's DOM as
              // the drag image. For images that DOM includes the caption area and
              // padding, which renders as a large white box around the image.
              // Passing the <img> element directly to setDragImage causes browsers
              // to use its natural bitmap dimensions rather than its rendered size
              // in the document, so wrap a cloned <img> in a sized container div.
              if (
                !(event.target instanceof HTMLElement) ||
                !event.dataTransfer
              ) {
                return false;
              }
              const component = event.target.closest(`.component-${this.name}`);
              const image =
                component?.querySelector<HTMLImageElement>(
                  `img.${EditorStyleHelper.imageHandle}`
                ) ?? component?.querySelector("img");
              if (!image) {
                return false;
              }

              const rect = image.getBoundingClientRect();
              const width = Math.round(rect.width);
              const height = Math.round(rect.height);
              if (width <= 0 || height <= 0) {
                return false;
              }

              const ghost = document.createElement("div");
              ghost.style.position = "fixed";
              ghost.style.top = "0";
              ghost.style.left = "0";
              ghost.style.width = `${width}px`;
              ghost.style.height = `${height}px`;
              ghost.style.zIndex = "-1";
              ghost.style.pointerEvents = "none";
              ghost.style.overflow = "hidden";
              ghost.style.borderRadius = getComputedStyle(image).borderRadius;

              const clone = image.cloneNode(false) as HTMLImageElement;
              clone.style.display = "block";
              clone.style.width = `${width}px`;
              clone.style.height = `${height}px`;
              clone.style.maxWidth = "none";
              clone.style.maxHeight = "none";
              clone.style.margin = "0";
              clone.style.opacity = "1";

              ghost.appendChild(clone);
              document.body.appendChild(ghost);

              const offsetX = Math.max(
                0,
                Math.min(width, Math.round(event.clientX - rect.left))
              );
              const offsetY = Math.max(
                0,
                Math.min(height, Math.round(event.clientY - rect.top))
              );
              event.dataTransfer.setDragImage(ghost, offsetX, offsetY);

              const cleanup = () => {
                ghost.remove();
              };
              if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(cleanup);
              } else {
                setTimeout(cleanup, 0);
              }
              return false;
            },
          },
          handleKeyDown: (view, event) => {
            // prevent prosemirror's default spacebar behavior
            // & zoom in if the selected node is image
            if (event.key === " ") {
              const { state } = view;
              const { selection } = state;
              if (selection instanceof NodeSelection) {
                const { node } = selection;
                if (node.type.name === "image") {
                  const image = view.dom.querySelector<HTMLImageElement>(
                    ".ProseMirror-selectednode img"
                  );
                  image?.click();
                  return true;
                }
              }
            }

            // Typing while an image is selected should edit its caption
            // instead of replacing the image node (and breaking any image row).
            const caption = findSelectedImageCaption(view);
            if (!caption) {
              return false;
            }

            if (
              event.target instanceof Node &&
              caption.contains(event.target)
            ) {
              return false;
            }

            // AltGr is reported as Ctrl+Alt on Windows, but types a character.
            const isShortcut =
              (event.ctrlKey || event.metaKey || event.altKey) &&
              !event.getModifierState?.("AltGraph");
            if (isShortcut) {
              return false;
            }

            if (
              event.key === "Dead" ||
              event.key === "Process" ||
              event.isComposing
            ) {
              focusCaptionAndInsertText(caption);
              return false;
            }

            if (Array.from(event.key).length === 1) {
              focusCaptionAndInsertText(caption, event.key);
              event.preventDefault();
              event.stopPropagation();
              return true;
            }

            return false;
          },
          handleTextInput: (view, _from, _to, text) => {
            // Fallback for IME / virtual keyboard text input when an image is selected.
            const caption = findSelectedImageCaption(view);
            if (!caption) {
              return false;
            }

            focusCaptionAndInsertText(caption, text);
            return true;
          },
        },
      }),
    ];
  }

  handleChangeSize =
    ({ node, getPos }: ComponentProps) =>
    ({ width, height }: { width: number; height?: number }) => {
      const { view, commands } = this.editor;
      const { doc, tr } = view.state;

      const pos = getPos();
      if (pos === undefined) {
        return;
      }

      const $pos = doc.resolve(pos);

      view.dispatch(tr.setSelection(new NodeSelection($pos)));
      commands["resizeImage"]({
        width,
        height: height || node.attrs.height,
      });
    };

  handleCaptionKeyDown =
    ({ node, getPos }: ComponentProps) =>
    (event: React.KeyboardEvent<HTMLParagraphElement>) => {
      // Pressing Enter in the caption field should move the cursor/selection
      // below the image (or image row) and create a new paragraph.
      if (event.key === "Enter") {
        event.preventDefault();

        const { view } = this.editor;
        const pos = getPos();
        if (pos === undefined) {
          return;
        }

        const $pos = view.state.doc.resolve(pos + node.nodeSize);
        const row =
          $pos.depth >= 1 && $pos.parent.type.name === "paragraph"
            ? getImageRow($pos.parent, $pos.before())
            : null;

        if (row && row.length > 1) {
          const afterRow = $pos.after();
          const paragraph = view.state.schema.nodes.paragraph.create();
          const tr = view.state.tr.insert(afterRow, paragraph);
          view.dispatch(
            tr
              .setSelection(TextSelection.create(tr.doc, afterRow + 1))
              .scrollIntoView()
          );
          view.focus();
          return;
        }

        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.near($pos))
            .split($pos.pos)
            .scrollIntoView()
        );
        view.focus();
        return;
      }

      // Pressing Backspace in an empty caption field focused the image.
      if (event.key === "Backspace" && event.currentTarget.innerText === "") {
        event.preventDefault();
        event.stopPropagation();
        const { view } = this.editor;
        const pos = getPos();
        if (pos === undefined) {
          return;
        }

        const $pos = view.state.doc.resolve(pos);
        const tr = view.state.tr.setSelection(new NodeSelection($pos));
        view.dispatch(tr);
        view.focus();
        return;
      }
    };

  handleCaptionBlur =
    ({ node, getPos }: ComponentProps) =>
    (event: React.FocusEvent<HTMLParagraphElement>) => {
      const caption = event.currentTarget.innerText;
      if (caption === node.attrs.alt) {
        return;
      }

      const { view } = this.editor;
      const { tr } = view.state;

      // The blur may fire while the node view is being torn down, at which
      // point the position no longer refers to this image in the document.
      const pos = getPos();
      if (pos === undefined || view.state.doc.nodeAt(pos)?.type !== node.type) {
        return;
      }

      const transaction = tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        alt: caption,
      });
      view.dispatch(transaction);
    };

  handleZoomIn =
    ({ getPos, view }: ComponentProps) =>
    () => {
      const pos = getPos();
      if (pos === undefined) {
        return;
      }

      this.editor.updateActiveLightboxImage(
        LightboxImageFactory.createLightboxImage(view, pos)
      );
    };

  handleClick =
    ({ getPos, view }: ComponentProps) =>
    () => {
      const pos = getPos();
      if (pos === undefined) {
        return;
      }

      this.editor.updateActiveLightboxImage(
        LightboxImageFactory.createLightboxImage(view, pos)
      );
    };

  handleDownload =
    ({ node }: ComponentProps) =>
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      return downloadImageNode(node);
    };

  handleEditDiagram =
    ({ getPos, view }: ComponentProps) =>
    () => {
      const { commands } = this.editor;
      if (!commands.editDiagram) {
        return;
      }
      const pos = getPos();
      if (pos === undefined) {
        return;
      }

      const $pos = view.state.doc.resolve(pos);
      view.dispatch(view.state.tr.setSelection(new NodeSelection($pos)));
      commands.editDiagram();
    };

  component = (props: ComponentProps) => {
    if (
      props.node.attrs.source === ImageSource.DiagramsNet &&
      !props.node.attrs.src
    ) {
      return (
        <DiagramPlaceholder
          onDoubleClick={this.handleEditDiagram(props)}
          {...props}
        />
      );
    }

    return (
      <ImageComponent
        {...props}
        onClick={this.handleClick(props)}
        onDownload={this.handleDownload(props)}
        onZoomIn={this.handleZoomIn(props)}
        onChangeSize={this.handleChangeSize(props)}
      >
        <Caption
          width={props.node.attrs.width}
          onBlur={this.handleCaptionBlur(props)}
          onKeyDown={this.handleCaptionKeyDown(props)}
          isSelected={props.isSelected}
          placeholder={t("Write a caption")}
        >
          {props.node.attrs.alt}
        </Caption>
      </ImageComponent>
    );
  };

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    // Skip the preceding space for images at the start of a list item or Markdown parsers may
    // render them as code blocks
    let markdown = state.inList ? "" : " ";

    markdown +=
      "![" +
      state.esc((node.attrs.alt || "").replace(/\n/g, "") || "", false) +
      "](" +
      state.esc(node.attrs.src || "", false);

    // Build the title attribute payload. The source tag (e.g. diagrams.net)
    // must round-trip so API-driven edits preserve draw.io editability.
    const titleParts: string[] = [];
    if (node.attrs.source) {
      titleParts.push(`${SOURCE_TOKEN_PREFIX}${node.attrs.source}`);
    }
    if (node.attrs.layoutClass) {
      titleParts.push(node.attrs.layoutClass);
    } else if (node.attrs.title) {
      titleParts.push(node.attrs.title);
    }
    if (node.attrs.shadow === false) {
      titleParts.push("no-shadow");
    }

    let size = "";
    if (node.attrs.width || node.attrs.height) {
      size = ` =${state.esc(
        node.attrs.width ? String(node.attrs.width) : "",
        false
      )}x${state.esc(
        node.attrs.height ? String(node.attrs.height) : "",
        false
      )}`;
    }

    if (titleParts.length > 0 || size) {
      let title = titleParts.join(" ").replace(/["\\]/g, "\\$&");
      if (state.inTable) {
        title = title.replace(/\|/g, "\\|");
      }
      markdown += ' "' + title + size + '"';
    }
    markdown += ")";
    state.write(markdown);
  }

  parseMarkdown() {
    return {
      node: "image",
      getAttrs: (token: Token) => ({
        src: token.attrGet("src"),
        alt: token.content || null,
        ...parseTitleAttribute(token?.attrGet("title") || ""),
      }),
    };
  }

  keys(): Record<string, Command> {
    return {
      ...super.keys(),
      "Mod-Alt-m": this.commentCommand,
    };
  }

  /**
   * Users that can comment but not edit cannot write the comment mark into
   * the document, so record a pending anchor instead and let the server
   * apply the mark on submission.
   */
  private get commentCommand(): Command {
    return this.options.readOnly && !this.options.canUpdate
      ? addDraftCommentAnchor({
          userId: this.options.userId,
          onCreate: this.options.onCreateCommentMark,
          onOpenCommentsSidebar: this.options.onOpenCommentsSidebar,
        })
      : addComment({ userId: this.options.userId });
  }

  commands({ type }: { type: NodeType }) {
    return {
      ...super.commands({ type }),
      downloadImage: (): Command => (state) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node } = state.selection;

        if (node.type.name !== "image") {
          return false;
        }

        void downloadImageNode(node);

        return true;
      },
      toggleImageShadow: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        const attrs = {
          ...node.attrs,
          shadow: node.attrs.shadow === false,
        };
        if (dispatch) {
          const tr = state.tr.setNodeMarkup(from, undefined, attrs);
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      setImageBreakText: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        const current = node.attrs.layoutClass as string | null | undefined;
        let nextLayoutClass: string | null;
        if (current === "left-50") {
          nextLayoutClass = "block-left";
        } else if (current === "right-50") {
          nextLayoutClass = "block-right";
        } else if (current === "full-width") {
          nextLayoutClass = null;
        } else {
          return true;
        }

        const attrs = {
          ...node.attrs,
          title: null,
          layoutClass: nextLayoutClass,
        };
        if (dispatch) {
          const tr = state.tr.setNodeMarkup(from, undefined, attrs);
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      setImageWrapText: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from, $from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        const current = node.attrs.layoutClass as string | null | undefined;
        if (isWrapLayout(current)) {
          return true;
        }

        const nextLayoutClass =
          current === "block-right" ? "right-50" : "left-50";

        // When switching an image inside a multi-image row to Wrap text, move
        // it into its own paragraph right after the row so the remaining images
        // stay intact as a Break text row/image.
        const row =
          $from.depth >= 1 && $from.parent.type.name === "paragraph"
            ? getImageRow($from.parent, $from.before())
            : null;
        if (row && row.some((item) => item.pos === from)) {
          if (dispatch) {
            const paragraphPos = $from.before();
            const paragraphEnd = $from.after();
            const remainingNodes = row
              .filter((item) => item.pos !== from)
              .map((item) => item.node);
            const wrappedNode = node.type.create(
              { ...node.attrs, title: null, layoutClass: nextLayoutClass },
              node.content,
              node.marks
            );
            const remainingParagraph = $from.parent.type.create(
              $from.parent.attrs,
              remainingNodes
            );
            const wrappedParagraph = $from.parent.type.create({}, wrappedNode);

            const tr = state.tr.replaceWith(paragraphPos, paragraphEnd, [
              remainingParagraph,
              wrappedParagraph,
            ]);
            const nextPos = paragraphPos + remainingParagraph.nodeSize + 1;
            dispatch(
              tr
                .setSelection(NodeSelection.create(tr.doc, nextPos))
                .scrollIntoView()
            );
          }
          return true;
        }

        const attrs = {
          ...node.attrs,
          title: null,
          layoutClass: nextLayoutClass,
        };
        if (dispatch) {
          const tr = state.tr.setNodeMarkup(from, undefined, attrs);
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      alignRight: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from, $from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        if (isWrapLayout(node.attrs.layoutClass)) {
          const attrs = {
            ...node.attrs,
            title: null,
            layoutClass: "right-50",
          };
          if (dispatch) {
            const tr = state.tr.setNodeMarkup(from, undefined, attrs);
            dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
          }
          return true;
        }

        const row =
          $from.depth >= 1 && $from.parent.type.name === "paragraph"
            ? getImageRow($from.parent, $from.before())
            : null;
        if (dispatch) {
          const tr = state.tr;
          if (row && row.some((item) => item.pos === from)) {
            row.forEach((item) => {
              tr.setNodeMarkup(item.pos, undefined, {
                ...item.node.attrs,
                title: null,
                layoutClass: "block-right",
              });
            });
            tr.setMeta(imageRowPluginKey, { skipNormalize: true });
          } else {
            tr.setNodeMarkup(from, undefined, {
              ...node.attrs,
              title: null,
              layoutClass: "block-right",
            });
          }
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      alignLeft: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from, $from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        if (isWrapLayout(node.attrs.layoutClass)) {
          const attrs = {
            ...node.attrs,
            title: null,
            layoutClass: "left-50",
          };
          if (dispatch) {
            const tr = state.tr.setNodeMarkup(from, undefined, attrs);
            dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
          }
          return true;
        }

        const row =
          $from.depth >= 1 && $from.parent.type.name === "paragraph"
            ? getImageRow($from.parent, $from.before())
            : null;
        if (dispatch) {
          const tr = state.tr;
          if (row && row.some((item) => item.pos === from)) {
            row.forEach((item) => {
              tr.setNodeMarkup(item.pos, undefined, {
                ...item.node.attrs,
                title: null,
                layoutClass: "block-left",
              });
            });
            tr.setMeta(imageRowPluginKey, { skipNormalize: true });
          } else {
            tr.setNodeMarkup(from, undefined, {
              ...node.attrs,
              title: null,
              layoutClass: "block-left",
            });
          }
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      alignFullWidth: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        let layoutClass: string | null = "full-width";
        if (state.selection.node.attrs.layoutClass === layoutClass) {
          layoutClass = null;
        }
        const attrs = {
          ...state.selection.node.attrs,
          title: null,
          layoutClass,
        };
        const { selection } = state;
        dispatch?.(state.tr.setNodeMarkup(selection.from, undefined, attrs));
        return true;
      },
      alignCenter: (): Command => (state, dispatch) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { node, from, $from } = state.selection;
        if (node.type.name !== "image") {
          return false;
        }

        const row =
          $from.depth >= 1 && $from.parent.type.name === "paragraph"
            ? getImageRow($from.parent, $from.before())
            : null;
        if (dispatch) {
          const tr = state.tr;
          if (row && row.some((item) => item.pos === from)) {
            row.forEach((item) => {
              tr.setNodeMarkup(item.pos, undefined, {
                ...item.node.attrs,
                layoutClass: null,
              });
            });
            tr.setMeta(imageRowPluginKey, { skipNormalize: true });
          } else {
            tr.setNodeMarkup(from, undefined, {
              ...node.attrs,
              layoutClass: null,
            });
          }
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)));
        }
        return true;
      },
      addImageToRow: (): Command => (state) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { view } = this.editor;
        const { node, to } = state.selection;
        const { uploadFile, onFileUploadStart, onFileUploadStop, onNotice } =
          this.editor.props;

        if (!uploadFile || node.type.name !== "image") {
          return false;
        }

        const inputElement = document.createElement("input");
        inputElement.type = "file";
        inputElement.multiple = true;
        inputElement.accept = AttachmentValidation.imageContentTypes.join(", ");
        inputElement.onchange = (event) => {
          const files = getEventFiles(event);
          void insertFiles(view, event, to, files, {
            uploadFile,
            onFileUploadStart,
            onFileUploadStop,
            onNotice,
            attrs: {
              layoutClass: node.attrs.layoutClass ?? null,
            },
          });
        };
        inputElement.click();

        return true;
      },
      moveImageInRow:
        ({ direction }: { direction: -1 | 1 }): Command =>
        (state, dispatch) => {
          if (!(state.selection instanceof NodeSelection)) {
            return false;
          }

          const { selection } = state;
          const { $from } = selection;
          if ($from.depth < 1 || $from.parent.type.name !== "paragraph") {
            return false;
          }

          const row = getImageRow($from.parent, $from.before());
          if (!row) {
            return false;
          }

          const currentIndex = row.findIndex(
            (item) => item.pos === selection.from
          );
          const targetIndex = currentIndex + direction;
          if (
            currentIndex === -1 ||
            targetIndex < 0 ||
            targetIndex >= row.length
          ) {
            return false;
          }

          const reordered = row.map((item) => item.node);
          const [movedNode] = reordered.splice(currentIndex, 1);
          reordered.splice(targetIndex, 0, movedNode);

          const contentStart = $from.start();
          const contentEnd = $from.end();
          let nextSelectedPos = contentStart;
          for (let i = 0; i < targetIndex; i += 1) {
            nextSelectedPos += reordered[i].nodeSize;
          }

          if (dispatch) {
            const tr = state.tr.replaceWith(
              contentStart,
              contentEnd,
              reordered
            );
            tr.setSelection(NodeSelection.create(tr.doc, nextSelectedPos))
              .setMeta(imageRowPluginKey, { skipNormalize: true })
              .setMeta("addToHistory", true)
              .scrollIntoView();
            dispatch(tr);
          }

          return true;
        },
      resizeImage:
        ({ width, height }: { width: number; height: number }): Command =>
        (state, dispatch) => {
          if (!(state.selection instanceof NodeSelection)) {
            return false;
          }

          const { selection } = state;
          const { $from } = selection;
          const row =
            $from.depth >= 1 ? getImageRow($from.parent, $from.before()) : null;

          if (row) {
            const pinnedIndex = row.findIndex(
              (item) => item.pos === selection.from
            );
            if (pinnedIndex !== -1) {
              const measuredWidth = this.editor?.view?.dom
                ? contentWidth(this.editor.view.dom)
                : Infinity;
              const pageWidth =
                Number.isFinite(measuredWidth) && measuredWidth > 0
                  ? measuredWidth
                  : DEFAULT_IMAGE_ROW_PAGE_WIDTH;

              const rowItems = row.map((item) => {
                if (
                  typeof item.node.attrs.width === "number" &&
                  item.node.attrs.width > 0
                ) {
                  return {
                    width: item.node.attrs.width,
                    height: item.node.attrs.height,
                  };
                }

                const dom = this.editor?.view?.nodeDOM(item.pos);
                if (dom instanceof HTMLElement) {
                  const wrapper =
                    dom.querySelector<HTMLElement>(
                      `.${EditorStyleHelper.imageWrapper}`
                    ) ?? dom;
                  const renderedWidth = Math.round(
                    wrapper.getBoundingClientRect().width
                  );
                  if (renderedWidth > 0) {
                    const img = dom.querySelector("img");
                    const renderedHeight =
                      img && img.naturalWidth > 0 && img.naturalHeight > 0
                        ? Math.round(
                            (renderedWidth * img.naturalHeight) /
                              img.naturalWidth
                          )
                        : item.node.attrs.height;
                    return {
                      width: renderedWidth,
                      height: renderedHeight,
                    };
                  }
                }

                return {
                  width: item.node.attrs.width,
                  height: item.node.attrs.height,
                };
              });

              const adjusted = fitRowImageWidths(rowItems, pageWidth, {
                pinnedIndex,
                pinnedWidth: width,
                pinnedHeight: height,
              });

              if (adjusted) {
                const tr = state.tr;
                row.forEach((item, index) => {
                  const next = adjusted[index];
                  tr.setNodeMarkup(item.pos, undefined, {
                    ...item.node.attrs,
                    width: next.width,
                    height: next.height ?? item.node.attrs.height,
                  });
                });
                const $pos = tr.doc.resolve(selection.from);
                dispatch?.(
                  tr
                    .setSelection(new NodeSelection($pos))
                    .setMeta(imageRowPluginKey, { skipNormalize: true })
                    .setMeta("addToHistory", true)
                );
                return true;
              }
            }
          }

          const transformedAttrs = {
            ...state.selection.node.attrs,
            width,
            height,
          };

          const tr = state.tr
            .setNodeMarkup(selection.from, undefined, transformedAttrs)
            .setMeta("addToHistory", true);

          const $pos = tr.doc.resolve(selection.from);
          dispatch?.(tr.setSelection(new NodeSelection($pos)));
          return true;
        },
      commentOnImage: (): Command => this.commentCommand,
      linkOnImage: (): Command => addLink({ href: "" }),
    };
  }

  inputRules({ type }: { type: NodeType }) {
    /**
     * Matches following attributes in Markdown-typed image: [, alt, src, class]
     *
     * Example:
     * ![Lorem](image.jpg) -> [, "Lorem", "image.jpg"]
     * ![](image.jpg "class") -> [, "", "image.jpg", "small"]
     * ![Lorem](image.jpg "class") -> [, "Lorem", "image.jpg", "small"]
     */
    const IMAGE_INPUT_REGEX =
      /!\[(?<alt>[^\][]*?)]\((?<filename>[^\][]*?)(?=“|\))“?(?<layoutclass>[^\][”]+)?”?\)$/;

    return [
      new InputRule(IMAGE_INPUT_REGEX, (state, match, start, end) => {
        const [okay, alt, src, matchedTitle] = match;
        const { tr } = state;

        if (okay) {
          tr.replaceWith(
            start - 1,
            end,
            type.create({
              src,
              alt,
              ...parseTitleAttribute(matchedTitle),
            })
          );
        }

        return tr;
      }),
    ];
  }
}
