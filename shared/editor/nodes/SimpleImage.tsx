import type Token from "markdown-it/lib/token.mjs";
import { InputRule } from "prosemirror-inputrules";
import type {
  Node as ProsemirrorNode,
  NodeSpec,
  NodeType,
} from "prosemirror-model";
import type { Command } from "prosemirror-state";
import { TextSelection, NodeSelection } from "prosemirror-state";
import * as React from "react";
import type { Primitive } from "utility-types";
import { getEventFiles } from "../../utils/files";
import { sanitizeImageSrc } from "../../utils/urls";
import { AttachmentValidation } from "../../validations";
import type { Options } from "../commands/insertFiles";
import insertFiles from "../commands/insertFiles";
import { selectBlockLikeVertically } from "../commands/selectBlockLikeVertically";
import { default as ImageComponent } from "../components/Image";
import type { MarkdownSerializerState } from "../lib/markdown/serializer";
import uploadPlaceholderPlugin from "../lib/uploadPlaceholder";
import { UploadPlugin } from "../plugins/UploadPlugin";
import type { ComponentProps } from "../types";
import Node from "./Node";
import { LightboxImageFactory } from "../lib/Lightbox";

export default class SimpleImage extends Node {
  options: Options & {
    userId?: string;
  };

  get name() {
    return "image";
  }

  /** The component relies on load events to reveal the image, and `toDOM` already emits a plain img. */
  get allowComponentInStaticHTML() {
    return false;
  }

  get schema(): NodeSpec {
    return {
      inline: true,
      attrs: {
        src: {
          default: "",
        },
        alt: {
          default: null,
        },
      },
      content: "text*",
      marks: "",
      group: "inline",
      selectable: true,
      draggable: true,
      parseDOM: [
        {
          tag: "div[class~=image]",
          getAttrs: (dom: HTMLDivElement) => {
            const img = dom.getElementsByTagName("img")[0];
            return {
              src: img?.getAttribute("src"),
              alt: img?.getAttribute("alt"),
              title: img?.getAttribute("title"),
            };
          },
        },
        {
          tag: "img",
          getAttrs: (dom: HTMLImageElement) => ({
            src: dom.getAttribute("src"),
            alt: dom.getAttribute("alt"),
            title: dom.getAttribute("title"),
          }),
        },
      ],
      toDOM: (node) => [
        "div",
        {
          class: "image",
        },
        [
          "img",
          {
            ...node.attrs,
            src: sanitizeImageSrc(node.attrs.src),
            contentEditable: "false",
          },
        ],
      ],
      leafText: (node) =>
        node.attrs.alt ? `(image: ${node.attrs.alt})` : "(image)",
    };
  }

  handleClick =
    ({ view, getPos }: ComponentProps) =>
    () => {
      const pos = getPos();
      if (pos === undefined) {
        return;
      }

      this.editor.updateActiveLightboxImage(
        LightboxImageFactory.createLightboxImage(view, pos)
      );
    };

  component = (props: ComponentProps) => (
    <ImageComponent {...props} onClick={this.handleClick(props)} />
  );

  keys(): Record<string, Command> {
    const isImage = (node: ProsemirrorNode) => node.type.name === this.name;
    return {
      ArrowUp: selectBlockLikeVertically(-1, isImage),
      ArrowDown: selectBlockLikeVertically(1, isImage),
      Enter: (state, dispatch) => {
        const { selection } = state;

        const hasTrailingContent = (
          parent: ProsemirrorNode,
          parentOffset: number
        ) => {
          let trailing = false;
          parent.forEach((child, offset) => {
            if (trailing || offset < parentOffset) {
              return;
            }
            if (child.isText && /^\s*$/.test(child.text ?? "")) {
              return;
            }
            trailing = true;
          });
          return trailing;
        };

        const insertParagraphAfterBlock = (afterBlockPos: number) => {
          const tr = state.tr;
          tr.insert(afterBlockPos, state.schema.nodes.paragraph.create({}));
          tr.setSelection(
            TextSelection.near(tr.doc.resolve(afterBlockPos + 1), 1)
          );
          dispatch?.(tr.scrollIntoView());
        };

        // Guard against a TextSelection landing inside an image atom (which has
        // `content: "text*"`); letting baseKeymap's splitBlock run at depth 2
        // would split and duplicate the image node onto the next line.
        if (
          selection instanceof TextSelection &&
          selection.$from.depth >= 2 &&
          selection.$from.parent.type.name === this.name
        ) {
          if (dispatch) {
            const afterImage = selection.$from.after();
            const $afterImage = state.doc.resolve(afterImage);
            if (
              hasTrailingContent($afterImage.parent, $afterImage.parentOffset)
            ) {
              const tr = state.tr.split(afterImage);
              tr.setSelection(
                TextSelection.near(tr.doc.resolve(afterImage + 2), 1)
              );
              dispatch(tr.scrollIntoView());
            } else {
              insertParagraphAfterBlock($afterImage.after());
            }
          }
          return true;
        }

        if (
          selection instanceof NodeSelection &&
          selection.node?.type.name === this.name
        ) {
          if (dispatch) {
            const $to = selection.$to;
            if (hasTrailingContent($to.parent, $to.parentOffset)) {
              const tr = state.tr.split(selection.to);
              tr.setSelection(
                TextSelection.near(tr.doc.resolve(selection.to + 2), 1)
              );
              dispatch(tr.scrollIntoView());
            } else {
              insertParagraphAfterBlock($to.after());
            }
          }
          return true;
        }

        return false;
      },
    };
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    state.write(
      " ![" +
        state.esc((node.attrs.alt || "").replace(/\n/g, "") || "", false) +
        "](" +
        state.esc(node.attrs.src || "", false) +
        ")"
    );
  }

  parseMarkdown() {
    return {
      node: "image",
      getAttrs: (token: Token) => ({
        src: token.attrGet("src"),
        alt: token.content || null,
      }),
    };
  }

  commands({ type }: { type: NodeType }) {
    return {
      deleteImage: (): Command => (state, dispatch) => {
        dispatch?.(state.tr.deleteSelection());
        return true;
      },
      replaceImage: (): Command => (state) => {
        if (!(state.selection instanceof NodeSelection)) {
          return false;
        }
        const { view } = this.editor;
        const { node } = state.selection;
        const { uploadFile, onFileUploadStart, onFileUploadStop, onNotice } =
          this.editor.props;

        if (!uploadFile) {
          throw new Error("uploadFile prop is required to replace images");
        }

        if (node.type.name !== "image") {
          return false;
        }

        // create an input element and click to trigger picker
        const inputElement = document.createElement("input");
        inputElement.type = "file";
        inputElement.accept = AttachmentValidation.imageContentTypes.join(", ");
        inputElement.onchange = (event) => {
          const files = getEventFiles(event);
          void insertFiles(view, event, state.selection.from, files, {
            uploadFile,
            onFileUploadStart,
            onFileUploadStop,
            onNotice,
            replaceExisting: true,
            attrs: {
              width: node.attrs.width,
              height: node.attrs.height,
              alt: node.attrs.alt,
              layoutClass: node.attrs.layoutClass,
            },
          });
        };
        inputElement.click();
        return true;
      },
      createImage:
        (attrs: Record<string, Primitive>): Command =>
        (state, dispatch) => {
          const { selection } = state;
          const position =
            selection instanceof TextSelection
              ? selection.$cursor?.pos
              : selection.$to.pos;
          if (position === undefined) {
            return false;
          }

          const node = type.create(attrs);
          const transaction = state.tr.insert(position, node);
          dispatch?.(transaction);
          return true;
        },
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
        const [okay, alt, src] = match;
        const { tr } = state;

        if (okay) {
          tr.replaceWith(
            start - 1,
            end,
            type.create({
              src,
              alt,
            })
          );
        }

        return tr;
      }),
    ];
  }

  get plugins() {
    return [uploadPlaceholderPlugin, new UploadPlugin(this.options)];
  }
}
