import copy from "copy-to-clipboard";
import { t } from "i18next";
import type Token from "markdown-it/lib/token.mjs";
import { chainCommands } from "prosemirror-commands";
import { textblockTypeInputRule } from "prosemirror-inputrules";
import type {
  NodeSpec,
  NodeType,
  Schema,
  Node as ProsemirrorNode,
} from "prosemirror-model";
import type { Command, EditorState } from "prosemirror-state";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
} from "prosemirror-state";
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeViewConstructor,
} from "prosemirror-view";
import type { Primitive } from "utility-types";
import type { UserPreferences } from "../../types";
import { isBrowser, isMac } from "../../utils/browser";
import backspaceToParagraph from "../commands/backspaceToParagraph";
import {
  newlineInCode,
  indentInCode,
  moveToNextNewline,
  moveToPreviousNewline,
  outdentInCode,
  enterInCode,
  backspaceInCode,
  deleteInCode,
  arrowLeftInCode,
  splitCodeBlockOnTripleBackticks,
} from "../commands/codeFence";
import { selectAll } from "../commands/selectAll";
import toggleBlockType from "../commands/toggleBlockType";
import { CodeHighlighting } from "../plugins/CodeHighlightingPlugin";
import Mermaid, {
  pluginKey as mermaidPluginKey,
  type MermaidState,
} from "../extensions/Mermaid";
import {
  codeLanguages,
  getRecentlyUsedCodeLanguage,
  setRecentlyUsedCodeLanguage,
} from "../lib/code";
import { isCode, isMermaid } from "../lib/isCode";
import { isRemoteTransaction, mapDecorations } from "../lib/multiplayer";
import { findBlockNodes } from "../queries/findChildren";
import type { MarkdownSerializerState } from "../lib/markdown/serializer";
import { escapeRawTableCell } from "../lib/markdown/tableCell";
import { findNextNewline, findPreviousNewline } from "../queries/findNewlines";
import {
  findParentNode,
  findParentNodeClosestToPos,
} from "../queries/findParentNode";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import { getMarkRange } from "../queries/getMarkRange";
import { isInCode } from "../queries/isInCode";
import { getEventTargetElement } from "../lib/eventTarget";
import { CODE_BLOCK_EDIT_TITLE_EVENT, CodeFenceView } from "./CodeFenceView";
import Node from "./Node";

const DEFAULT_LANGUAGE = "javascript";

/** Fraction of the viewport height above which a code block is collapsible. */
const COLLAPSE_HEIGHT_RATIO = 0.5;

/** Approximate rendered line height of a code block, in pixels. */
const CODE_LINE_HEIGHT = 20;

/**
 * Fraction of the document text above which a code block is not
 * auto-collapsed, as collapsing it would hide most of the document.
 */
const AUTO_COLLAPSE_MAX_DOC_RATIO = 0.5;

export const collapseKey = new PluginKey<CollapseState>("collapse-code-block");

export const codeWrapPluginKey = new PluginKey<CodeWrapState>(
  "code-block-wrap-override"
);

/**
 * Reduce a language attribute or fence info string to a single safe token, so
 * it cannot break the fence line when written back to markdown.
 *
 * @param language - the language attribute or fence info string.
 * @returns the first whitespace-separated token with backticks removed.
 */
function sanitizeLanguage(language: string | null | undefined): string {
  return String(language ?? "")
    .replace(/`/g, "")
    .trim()
    .split(/\s/)[0];
}

/**
 * Sanitize an optional code block title so it cannot contain backticks or line
 * breaks that would break markdown fences.
 *
 * @param title - the raw title string.
 * @returns the trimmed title, or null when empty.
 */
function sanitizeTitle(title: string | null | undefined): string | null {
  if (typeof title !== "string") {
    return null;
  }

  const cleaned = title.replace(/[`\r\n]/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Parse a markdown code fence info string into language, optional title, and
 * optional reading-mode collapsed preference.
 *
 * @param info - the raw markdown fence info string.
 * @returns parsed language, title, and collapsed attributes.
 */
export function parseFenceInfo(info: string | null | undefined): {
  language: string;
  title: string | null;
  collapsed: boolean | null;
} {
  const raw = String(info ?? "")
    .replace(/[`\r\n]/g, "")
    .trim();

  if (!raw) {
    return { language: "", title: null, collapsed: null };
  }

  let title: string | null = null;
  let collapsed: boolean | null = null;

  let remainder = raw.replace(
    /(?:^|\s)title="((?:[^"\\]|\\.)*)"(?=\s|$)/,
    (_match, value: string) => {
      title = sanitizeTitle(value.replace(/\\(["\\])/g, "$1"));
      return " ";
    }
  );

  remainder = remainder.replace(
    /(?:^|\s)collapsed=(true|false)(?=\s|$)/,
    (_match, value: string) => {
      collapsed = value === "true";
      return " ";
    }
  );

  return {
    language: sanitizeLanguage(remainder),
    title,
    collapsed,
  };
}

/**
 * Serialize code block attributes into a safe markdown fence info string.
 *
 * @param attrs - the code block node attributes.
 * @returns the serialized fence info string.
 */
export function serializeFenceInfo(attrs: {
  language?: string | null;
  title?: string | null;
  collapsed?: boolean | null;
}): string {
  const parts: string[] = [];
  const language = sanitizeLanguage(attrs.language);
  if (language) {
    parts.push(language);
  }

  const title = sanitizeTitle(attrs.title);
  if (title) {
    const escaped = title.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    parts.push(`title="${escaped}"`);
  }

  if (typeof attrs.collapsed === "boolean") {
    parts.push(`collapsed=${attrs.collapsed}`);
  }

  return parts.join(" ");
}

interface CollapseState {
  /** Whether the editor is currently in read-only (reading) mode. */
  readOnly: boolean;
  /** Positions of code blocks taller than COLLAPSE_HEIGHT_RATIO of the viewport. */
  tallBlocks: Set<number>;
  /** Positions of code blocks that can be collapsed or expanded in the current mode. */
  collapsibleBlocks: Set<number>;
  /** Positions of code blocks currently collapsed by the user, config, or auto-collapse. */
  collapsedBlocks: Set<number>;
  /** Node decorations that mark collapsible, collapsed, and read-only states. */
  decorations: DecorationSet;
}

interface CodeWrapState {
  /** Local per-block wrap overrides (pos -> wrapped), used in read-only mode. */
  overrides: Map<number, boolean>;
  /** Node decorations applying local wrap override classes. */
  decorations: DecorationSet;
}

/**
 * Determine whether a code block is currently rendered with word wrap enabled,
 * taking into account any local read-only override.
 *
 * @param state - the current editor state.
 * @param pos - the document position of the code block node.
 * @param node - the code block node.
 * @returns true when the code block is wrapped.
 */
export function isCodeBlockWrapped(
  state: EditorState,
  pos: number,
  node: ProsemirrorNode
): boolean {
  const override = codeWrapPluginKey.getState(state)?.overrides.get(pos);
  return override ?? Boolean(node.attrs.wrap);
}

/**
 * Resolve a code block from an explicit document position or the current selection.
 *
 * @param state - the current editor state.
 * @param pos - optional document position of the code block.
 * @returns the resolved code block node and position, or undefined.
 */
function resolveCodeBlock(state: EditorState, pos?: number) {
  if (pos !== undefined) {
    const node = state.doc.nodeAt(pos);
    if (node && isCode(node)) {
      return { pos, node };
    }
  }

  if (
    state.selection instanceof NodeSelection &&
    isCode(state.selection.node)
  ) {
    return { pos: state.selection.from, node: state.selection.node };
  }

  return findParentNode(isCode)(state.selection);
}

/**
 * Build a CodeWrapState with node decorations for all active local wrap overrides.
 *
 * @param doc - the document to build decorations against.
 * @param overrides - map of code block positions to local wrap overrides.
 * @returns the updated wrap override plugin state.
 */
function buildCodeWrapState(
  doc: ProsemirrorNode,
  overrides: Map<number, boolean>
): CodeWrapState {
  const decorations: Decoration[] = [];
  const validOverrides = new Map<number, boolean>();

  for (const [pos, wrap] of overrides) {
    const node = doc.nodeAt(pos);
    if (!node || !isCode(node)) {
      continue;
    }

    if (wrap === Boolean(node.attrs.wrap)) {
      continue;
    }

    validOverrides.set(pos, wrap);
    decorations.push(
      Decoration.node(
        pos,
        pos + node.nodeSize,
        { class: wrap ? "with-line-wrap" : "without-line-wrap" },
        { wrapOverride: wrap }
      )
    );
  }

  return {
    overrides: validOverrides,
    decorations: DecorationSet.create(doc, decorations),
  };
}

/**
 * Expand the collapsed code block that contains a document position.
 *
 * @param pos - the document position inside the code block.
 * @returns a command that expands the code block when it is collapsed.
 */
export function expandCodeBlockAt(pos: number): Command {
  return (state, dispatch) => {
    const $pos = state.doc.resolve(pos);
    const codeBlock = findParentNodeClosestToPos($pos, isCode);
    if (!codeBlock) {
      return false;
    }

    const collapseState = collapseKey.getState(state);
    if (!collapseState?.collapsedBlocks.has(codeBlock.pos)) {
      return false;
    }

    dispatch?.(
      state.tr
        .setMeta(collapseKey, { expand: codeBlock.pos })
        .setMeta("addToHistory", false)
    );
    return true;
  };
}

/**
 * Find all code block positions whose estimated height exceeds
 * COLLAPSE_HEIGHT_RATIO of the viewport height.
 *
 * @param doc - the document to scan.
 * @returns set of positions of tall code blocks.
 */
function findTallBlocks(doc: ProsemirrorNode): Set<number> {
  const tall = new Set<number>();
  if (!isBrowser) {
    return tall;
  }
  const maxLines =
    (window.innerHeight * COLLAPSE_HEIGHT_RATIO) / CODE_LINE_HEIGHT;
  for (const block of findBlockNodes(doc, true)) {
    if (isCode(block.node)) {
      const lines = (block.node.textContent.match(/\n/g)?.length ?? 0) + 1;
      if (lines > maxLines) {
        tall.add(block.pos);
      }
    }
  }
  return tall;
}

/**
 * Find all code block positions that can be collapsed/expanded in the current
 * mode (tall blocks, plus blocks explicitly configured to collapse in reading mode).
 *
 * @param doc - the document to scan.
 * @param tallBlocks - positions of tall code blocks.
 * @param readOnly - whether the editor is in reading mode.
 * @returns set of collapsible code block positions.
 */
function findCollapsibleBlocks(
  doc: ProsemirrorNode,
  tallBlocks: Set<number>,
  readOnly: boolean
): Set<number> {
  const collapsible = new Set<number>(tallBlocks);
  if (!readOnly) {
    return collapsible;
  }

  for (const block of findBlockNodes(doc, true)) {
    if (isCode(block.node) && block.node.attrs.collapsed === true) {
      collapsible.add(block.pos);
    }
  }

  return collapsible;
}

/**
 * Find the code blocks that should start collapsed. Explicit reading-mode
 * collapse settings take precedence over the automatic tall-block heuristic.
 *
 * @param doc - the document to scan.
 * @param tallBlocks - positions of tall code blocks in the document.
 * @param readOnly - whether the editor is in reading mode.
 * @returns set of positions of code blocks that should start collapsed.
 */
function findInitialCollapsedBlocks(
  doc: ProsemirrorNode,
  tallBlocks: Set<number>,
  readOnly: boolean
): Set<number> {
  const docLength = doc.textContent.length;
  const collapsed = new Set<number>();

  for (const block of findBlockNodes(doc, true)) {
    if (!isCode(block.node)) {
      continue;
    }

    const pref = block.node.attrs.collapsed;

    if (pref === false) {
      continue;
    }

    if (pref === true) {
      if (readOnly) {
        collapsed.add(block.pos);
      }
      continue;
    }

    if (
      tallBlocks.has(block.pos) &&
      block.node.textContent.length <= docLength * AUTO_COLLAPSE_MAX_DOC_RATIO
    ) {
      collapsed.add(block.pos);
    }
  }

  return collapsed;
}

/**
 * Build a CollapseState with node decorations that track read-only mode,
 * collapsible blocks, and collapsed blocks.
 *
 * @param doc - the document to build decorations against.
 * @param readOnly - whether the editor is in reading mode.
 * @param tallBlocks - positions of tall code blocks.
 * @param collapsedBlocks - positions of currently collapsed code blocks.
 * @returns the built collapse state.
 */
function buildCollapseState(
  doc: ProsemirrorNode,
  readOnly: boolean,
  tallBlocks: Set<number>,
  collapsedBlocks: Set<number>
): CollapseState {
  const collapsibleBlocks = findCollapsibleBlocks(doc, tallBlocks, readOnly);
  const effectiveCollapsed = new Set<number>();
  const decorations: Decoration[] = [];

  for (const block of findBlockNodes(doc, true)) {
    if (!isCode(block.node)) {
      continue;
    }

    const isCollapsible = collapsibleBlocks.has(block.pos);
    const isCollapsed = isCollapsible && collapsedBlocks.has(block.pos);
    if (isCollapsed) {
      effectiveCollapsed.add(block.pos);
    }

    decorations.push(
      Decoration.node(
        block.pos,
        block.pos + block.node.nodeSize,
        isCollapsed ? { class: "collapsed" } : {},
        { collapsible: isCollapsible, collapsed: isCollapsed, readOnly }
      )
    );
  }

  return {
    readOnly,
    tallBlocks,
    collapsibleBlocks,
    collapsedBlocks: effectiveCollapsed,
    decorations: DecorationSet.create(doc, decorations),
  };
}

/**
 * Options for the CodeFence node.
 */
type CodeFenceOptions = {
  /** Display preferences for the logged in user, if any. */
  userPreferences?: UserPreferences | null;
};

export default class CodeFence extends Node<CodeFenceOptions> {
  get showLineNumbers(): boolean {
    return this.options.userPreferences?.codeBlockLineNumbers ?? true;
  }

  get name() {
    return "code_fence";
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        language: {
          default: DEFAULT_LANGUAGE,
          // Null is permitted as existing documents can contain code blocks
          // written before a language was always recorded.
          validate: "string|null",
        },
        wrap: {
          default: false,
          validate: "boolean",
        },
        title: {
          default: null,
          validate: "string|null",
        },
        collapsed: {
          default: null,
          validate: "boolean|null",
        },
      },
      content: "text*",
      marks: "comment",
      group: "block",
      code: true,
      defining: true,
      draggable: false,
      parseDOM: [
        {
          tag: `.${EditorStyleHelper.codeBlock}`,
          preserveWhitespace: "full",
          contentElement: (node: HTMLElement) =>
            node.querySelector("code") || node,
          getAttrs: (dom: HTMLDivElement) => ({
            language: dom.dataset.language,
            wrap: dom.classList.contains("with-line-wrap"),
            title: sanitizeTitle(dom.dataset.title),
            collapsed:
              dom.dataset.collapsed === "true"
                ? true
                : dom.dataset.collapsed === "false"
                  ? false
                  : null,
          }),
        },
        {
          tag: "pre",
          preserveWhitespace: "full",
          getAttrs: (dom: HTMLElement) => {
            // Single-line content stays inline, see the "code" rule below.
            if (!dom.textContent?.includes("\n")) {
              return false;
            }
            return {
              language:
                dom.dataset.language ??
                dom.querySelector("code")?.dataset.language,
            };
          },
        },
        {
          tag: "code",
          preserveWhitespace: "full",
          getAttrs: (dom) => {
            // Only parse code blocks that contain newlines for code fences,
            // otherwise the code mark rule will be applied.
            if (!dom.textContent?.includes("\n")) {
              return false;
            }
            return { language: dom.dataset.language };
          },
        },
      ],
      toDOM: (node) => {
        const title = sanitizeTitle(node.attrs.title);
        const classes = [
          EditorStyleHelper.codeBlock,
          node.attrs.wrap ? "with-line-wrap" : "",
          this.showLineNumbers ? "with-line-numbers" : "",
          title ? EditorStyleHelper.codeBlockWithHeader : "",
        ]
          .filter(Boolean)
          .join(" ");

        const domAttrs: Record<string, string | null> = {
          class: classes,
          "data-language": node.attrs.language,
        };

        if (title) {
          domAttrs["data-title"] = title;
        }

        if (typeof node.attrs.collapsed === "boolean") {
          domAttrs["data-collapsed"] = String(node.attrs.collapsed);
        }

        if (title) {
          return [
            "div",
            domAttrs,
            [
              "div",
              { class: EditorStyleHelper.codeBlockHeader },
              ["span", { class: EditorStyleHelper.codeBlockTitle }, title],
            ],
            ["pre", ["code", { spellCheck: "false" }, 0]],
          ];
        }

        return ["div", domAttrs, ["pre", ["code", { spellCheck: "false" }, 0]]];
      },
    };
  }

  commands({ type, schema }: { type: NodeType; schema: Schema }) {
    return {
      code_block: (attrs?: Record<string, Primitive>): Command => {
        if (attrs?.language) {
          setRecentlyUsedCodeLanguage(attrs.language as string);
        }

        return (state, dispatch, view) => {
          const existing = findParentNode(isCode)(state.selection);
          const mergedAttrs = {
            language: getRecentlyUsedCodeLanguage() ?? DEFAULT_LANGUAGE,
            ...(existing
              ? {
                  wrap: existing.node.attrs.wrap,
                  title: existing.node.attrs.title,
                  collapsed: existing.node.attrs.collapsed,
                }
              : {}),
            ...attrs,
          };

          return toggleBlockType(type, schema.nodes.paragraph, mergedAttrs)(
            state,
            dispatch,
            view
          );
        };
      },
      expandCodeBlockAt: (pos: number) => expandCodeBlockAt(pos),
      toggleCodeBlockCollapse: (): Command => (state, dispatch) => {
        const codeBlock = findParentNode(isCode)(state.selection);
        if (!codeBlock) {
          return false;
        }

        if (dispatch) {
          dispatch(
            state.tr
              .setMeta(collapseKey, {
                toggle: codeBlock.pos,
              })
              .setMeta("addToHistory", false)
          );
        }
        return true;
      },
      toggleCodeBlockWrap:
        (attrs?: { pos?: number }): Command =>
        (state, dispatch, view) => {
          const codeBlock = resolveCodeBlock(state, attrs?.pos);
          if (!codeBlock) {
            return false;
          }

          const readOnly = this.editor
            ? Boolean(this.editor.props.readOnly)
            : view
              ? !view.editable
              : false;

          if (readOnly) {
            const nextWrap = !isCodeBlockWrapped(
              state,
              codeBlock.pos,
              codeBlock.node
            );
            dispatch?.(
              state.tr
                .setMeta(codeWrapPluginKey, {
                  pos: codeBlock.pos,
                  wrap: nextWrap,
                })
                .setMeta("addToHistory", false)
            );
            return true;
          }

          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(codeBlock.pos, undefined, {
                ...codeBlock.node.attrs,
                wrap: !codeBlock.node.attrs.wrap,
              })
            );
          }
          return true;
        },
      editCodeBlockTitle:
        (attrs?: { pos?: number }): Command =>
        (state, _dispatch, view) => {
          const codeBlock = resolveCodeBlock(state, attrs?.pos);
          if (!codeBlock || !view || !view.editable) {
            return false;
          }

          const dom = view.nodeDOM(codeBlock.pos);
          if (!(dom instanceof HTMLElement)) {
            return false;
          }

          dom.dispatchEvent(new CustomEvent(CODE_BLOCK_EDIT_TITLE_EVENT));
          return true;
        },
      setCodeBlockTitle:
        (attrs: { pos?: number; title: string | null }): Command =>
        (state, dispatch) => {
          const codeBlock = resolveCodeBlock(state, attrs?.pos);
          if (!codeBlock) {
            return false;
          }

          const nextTitle = sanitizeTitle(attrs.title);
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(codeBlock.pos, undefined, {
                ...codeBlock.node.attrs,
                title: nextTitle,
              })
            );
          }
          return true;
        },
      setCodeBlockReadingCollapse:
        (attrs: { pos?: number; collapsed: boolean | null }): Command =>
        (state, dispatch) => {
          const codeBlock = resolveCodeBlock(state, attrs?.pos);
          if (!codeBlock) {
            return false;
          }

          const nextCollapsed =
            typeof attrs.collapsed === "boolean" ? attrs.collapsed : null;

          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(codeBlock.pos, undefined, {
                ...codeBlock.node.attrs,
                collapsed: nextCollapsed,
              })
            );
          }
          return true;
        },
      edit_mermaid: (): Command => (state, dispatch) => {
        const codeBlock =
          state.selection instanceof NodeSelection &&
          isCode(state.selection.node)
            ? { pos: state.selection.from, node: state.selection.node }
            : findParentNode(isCode)(state.selection);
        if (!codeBlock || !isMermaid(codeBlock.node)) {
          return false;
        }

        const mermaidState = mermaidPluginKey.getState(state) as MermaidState;
        const decorations = mermaidState?.decorationSet.find(
          codeBlock.pos,
          codeBlock.pos + codeBlock.node.nodeSize
        );
        const nodeDecoration = decorations?.find(
          (d) => d.spec.diagramId && d.from === codeBlock.pos
        );
        const diagramId = nodeDecoration?.spec.diagramId;

        if (dispatch && diagramId) {
          dispatch(
            state.tr
              .setMeta(mermaidPluginKey, {
                editingId:
                  mermaidState?.editingId === diagramId ? undefined : diagramId,
              })
              .setSelection(TextSelection.create(state.doc, codeBlock.pos + 1))
              .scrollIntoView()
          );
        }
        return true;
      },
      copyToClipboard:
        (attrs?: { pos?: number }): Command =>
        (state, dispatch) => {
          const node =
            attrs?.pos !== undefined ? state.doc.nodeAt(attrs.pos) : null;
          const codeBlock =
            node && isCode(node)
              ? node
              : findParentNode(isCode)(state.selection)?.node;

          if (codeBlock) {
            copy(codeBlock.textContent);
            this.editor.props.onNotice?.(t("Copied to clipboard"));
            return true;
          }

          const { doc, tr } = state;
          const range =
            getMarkRange(
              doc.resolve(state.selection.from),
              this.editor.schema.marks.code_inline
            ) ||
            getMarkRange(
              doc.resolve(state.selection.to),
              this.editor.schema.marks.code_inline
            );

          if (range) {
            const $end = doc.resolve(range.to);
            tr.setSelection(new TextSelection($end, $end));
            dispatch?.(tr);

            copy(tr.doc.textBetween(state.selection.from, state.selection.to));
            this.editor.props.onNotice?.(t("Copied to clipboard"));
            return true;
          }

          return false;
        },
    };
  }

  get allowInReadOnly() {
    return true;
  }

  keys({ type, schema }: { type: NodeType; schema: Schema }) {
    const output: Record<string, Command> = {
      // Both shortcuts work, but Shift-Ctrl-c matches the one in the menu
      "Shift-Ctrl-c": toggleBlockType(type, schema.nodes.paragraph),
      "Shift-Ctrl-\\": toggleBlockType(type, schema.nodes.paragraph),
      "Shift-Tab": outdentInCode,
      Tab: indentInCode,
      Enter: enterInCode,
      Backspace: chainCommands(backspaceInCode, backspaceToParagraph(type)),
      Delete: deleteInCode,
      ArrowLeft: arrowLeftInCode,
      "Shift-Enter": newlineInCode,
      "Mod-a": selectAll(type),
      "Mod-]": indentInCode,
      "Mod-[": outdentInCode,
    };

    if (isMac) {
      return {
        ...output,
        "Ctrl-a": moveToPreviousNewline,
        "Ctrl-e": moveToNextNewline,
      };
    }

    return output;
  }

  /** Plugins for collapsible code block behavior and local read-only wrap overrides. */
  private collapsePlugins(): Plugin[] {
    const createCodeFenceView: NodeViewConstructor = (
      node,
      view,
      getPos,
      decorations
    ) => new CodeFenceView(node, view, getPos, decorations);

    return [
      // Local read-only wrap override plugin: lets readers toggle wrap without mutating the doc.
      new Plugin<CodeWrapState>({
        key: codeWrapPluginKey,
        state: {
          init: () => ({
            overrides: new Map<number, boolean>(),
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, oldState, newState) => {
            const collapseMeta = tr.getMeta(collapseKey);
            if (collapseMeta?.readOnly === false) {
              return prev.overrides.size > 0
                ? {
                    overrides: new Map<number, boolean>(),
                    decorations: DecorationSet.empty,
                  }
                : prev;
            }

            const meta = tr.getMeta(codeWrapPluginKey);
            if (
              meta &&
              typeof meta.pos === "number" &&
              typeof meta.wrap === "boolean"
            ) {
              const next = new Map(prev.overrides);
              next.set(meta.pos, meta.wrap);
              return buildCodeWrapState(newState.doc, next);
            }

            if (tr.docChanged && prev.overrides.size > 0) {
              const mapped = new Map<number, boolean>();
              const mappedSet = mapDecorations(prev.decorations, tr, newState);
              for (const decoration of mappedSet.find()) {
                if (typeof decoration.spec.wrapOverride === "boolean") {
                  mapped.set(decoration.from, decoration.spec.wrapOverride);
                }
              }
              return buildCodeWrapState(newState.doc, mapped);
            }

            return prev;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
      // Main collapse plugin: manages state and decorations
      new Plugin<CollapseState>({
        key: collapseKey,
        state: {
          init: (_config, state) => {
            const readOnly = Boolean(this.editor?.props.readOnly);
            const tallBlocks = findTallBlocks(state.doc);
            return buildCollapseState(
              state.doc,
              readOnly,
              tallBlocks,
              findInitialCollapsedBlocks(state.doc, tallBlocks, readOnly)
            );
          },
          apply: (tr, prev, oldState, newState) => {
            const meta = tr.getMeta(collapseKey);

            // Recompute collapse state when switching between reading and edit mode.
            if (typeof meta?.readOnly === "boolean") {
              if (meta.readOnly === prev.readOnly) {
                return prev;
              }

              const tallBlocks = findTallBlocks(newState.doc);
              return buildCollapseState(
                newState.doc,
                meta.readOnly,
                tallBlocks,
                findInitialCollapsedBlocks(
                  newState.doc,
                  tallBlocks,
                  meta.readOnly
                )
              );
            }

            // Toggle collapsed state
            if (meta?.toggle !== undefined) {
              const next = new Set(prev.collapsedBlocks);
              if (next.has(meta.toggle)) {
                next.delete(meta.toggle);
              } else {
                next.add(meta.toggle);
              }
              return buildCollapseState(
                newState.doc,
                prev.readOnly,
                prev.tallBlocks,
                next
              );
            }

            // Expand a specific block (auto-expand on focus)
            if (meta?.expand !== undefined) {
              if (prev.collapsedBlocks.has(meta.expand)) {
                const next = new Set(prev.collapsedBlocks);
                next.delete(meta.expand);
                return buildCollapseState(
                  newState.doc,
                  prev.readOnly,
                  prev.tallBlocks,
                  next
                );
              }
              return prev;
            }

            // Recompute collapsible blocks on doc changes. Newly collapsible
            // blocks are only auto-collapsed when content arrives via load/remote
            // sync — never while the user is typing, which would collapse the
            // block under the cursor.
            if (tr.docChanged) {
              const tallBlocks = findTallBlocks(newState.doc);
              const collapsibleBlocks = findCollapsibleBlocks(
                newState.doc,
                tallBlocks,
                prev.readOnly
              );
              const collapsedBlocks = new Set<number>();
              const isRemote = isRemoteTransaction(tr, newState);
              const autoCollapsedBlocks = isRemote
                ? findInitialCollapsedBlocks(
                    newState.doc,
                    tallBlocks,
                    prev.readOnly
                  )
                : new Set<number>();
              const previousBlockDecorations: Decoration[] = [];
              for (const pos of prev.collapsibleBlocks) {
                const node = oldState.doc.nodeAt(pos);
                if (!node || !isCode(node)) {
                  continue;
                }

                previousBlockDecorations.push(
                  Decoration.node(
                    pos,
                    pos + node.nodeSize,
                    {},
                    {
                      collapsed: prev.collapsedBlocks.has(pos),
                      attrCollapsed: node.attrs.collapsed,
                      trackedCodeBlock: true,
                    }
                  )
                );
              }

              const mappedCollapsibleBlocks = new Set<number>();
              const mappedCollapsedBlocks = new Set<number>();
              const mappedPrevAttrCollapsed = new Map<number, boolean | null>();
              const previousBlocks = DecorationSet.create(
                oldState.doc,
                previousBlockDecorations
              );
              for (const decoration of mapDecorations(
                previousBlocks,
                tr,
                newState
              ).find()) {
                if (!decoration.spec.trackedCodeBlock) {
                  continue;
                }

                mappedCollapsibleBlocks.add(decoration.from);
                mappedPrevAttrCollapsed.set(
                  decoration.from,
                  decoration.spec.attrCollapsed ?? null
                );
                if (decoration.spec.collapsed) {
                  mappedCollapsedBlocks.add(decoration.from);
                }
              }

              for (const pos of collapsibleBlocks) {
                const node = newState.doc.nodeAt(pos);
                const attrCollapsed = node?.attrs.collapsed ?? null;
                const prevAttrCollapsed =
                  mappedPrevAttrCollapsed.get(pos) ?? null;

                if (!mappedCollapsibleBlocks.has(pos)) {
                  // Newly collapsible blocks start collapsed only on load/remote sync
                  if (autoCollapsedBlocks.has(pos)) {
                    collapsedBlocks.add(pos);
                  }
                } else if (
                  isRemote &&
                  attrCollapsed === false &&
                  prevAttrCollapsed !== false
                ) {
                  // Remote edit explicitly requested expanded in reading mode
                  continue;
                } else if (
                  isRemote &&
                  prev.readOnly &&
                  attrCollapsed === true &&
                  prevAttrCollapsed !== true
                ) {
                  // Remote edit explicitly requested collapsed in reading mode
                  collapsedBlocks.add(pos);
                } else if (mappedCollapsedBlocks.has(pos)) {
                  // Preserve previous collapsed state
                  collapsedBlocks.add(pos);
                }
              }

              return buildCollapseState(
                newState.doc,
                prev.readOnly,
                tallBlocks,
                collapsedBlocks
              );
            }

            return prev;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state)?.decorations ?? DecorationSet.empty;
          },
          // Collapse applies to every code node type, see isCode.
          nodeViews: {
            code_fence: createCodeFenceView,
            code_block: createCodeFenceView,
          },
        },
      }),
      // Click handler for toggle button + auto-expand on focus
      new Plugin({
        key: new PluginKey("collapse-toggle"),
        appendTransaction: (transactions, oldState, newState) => {
          const hasCollapseMeta = transactions.some((tr) =>
            tr.getMeta(collapseKey)
          );
          const hasSelectionSet = transactions.some((tr) => tr.selectionSet);
          if (hasCollapseMeta || !hasSelectionSet) {
            return null;
          }

          const codeBlock = findParentNode(isCode)(newState.selection);
          const collapseState = collapseKey.getState(newState);
          if (
            !codeBlock ||
            !collapseState?.collapsedBlocks.has(codeBlock.pos)
          ) {
            return null;
          }

          // Only auto-expand when the selection moved INTO the block. If the
          // selection was already inside this block (e.g. after the user just
          // clicked Collapse while the cursor was inside), don't re-expand.
          const oldCodeBlock = findParentNode(isCode)(oldState.selection);
          if (oldCodeBlock?.pos === codeBlock.pos) {
            return null;
          }

          return newState.tr
            .setMeta(collapseKey, { expand: codeBlock.pos })
            .setMeta("addToHistory", false);
        },
        props: {
          handleDOMEvents: {
            mousedown: (view: EditorView, event: MouseEvent) => {
              const button = getEventTargetElement(event)?.closest(
                `.${EditorStyleHelper.codeBlockToggle}`
              );
              if (!button) {
                return false;
              }

              const codeBlockEl = button.closest(
                `.${EditorStyleHelper.codeBlock}`
              );
              if (!codeBlockEl) {
                return false;
              }

              const codeEl = codeBlockEl.querySelector("code");
              if (!codeEl) {
                return false;
              }

              const pos = view.posAtDOM(codeEl, 0);
              const $pos = view.state.doc.resolve(pos);
              const parent = findParentNodeClosestToPos($pos, isCode);
              if (!parent) {
                return false;
              }

              const collapseState = collapseKey.getState(view.state);
              const isCollapsing = !collapseState?.collapsedBlocks.has(
                parent.pos
              );

              view.dispatch(
                view.state.tr
                  .setMeta(collapseKey, { toggle: parent.pos })
                  .setMeta("addToHistory", false)
              );

              if (isCollapsing) {
                codeBlockEl.scrollIntoView({ block: "nearest" });
              }

              event.preventDefault();
              event.stopPropagation();
              return true;
            },
          },
        },
      }),
    ];
  }

  get plugins() {
    const createActiveCodeBlockDecoration = (state: EditorState) => {
      const codeBlock = findParentNode(isCode)(state.selection);
      if (!codeBlock) {
        return DecorationSet.empty;
      }

      if (isMermaid(codeBlock.node)) {
        const mermaidState = mermaidPluginKey.getState(state) as MermaidState;
        const decorations = mermaidState?.decorationSet.find(
          codeBlock.pos,
          codeBlock.pos + codeBlock.node.nodeSize
        );
        const nodeDecoration = decorations?.find(
          (d) => d.spec.diagramId && d.from === codeBlock.pos
        );
        const diagramId = nodeDecoration?.spec.diagramId;

        if (!diagramId || mermaidState?.editingId !== diagramId) {
          return DecorationSet.empty;
        }
      }

      const decoration = Decoration.node(
        codeBlock.pos,
        codeBlock.pos + codeBlock.node.nodeSize,
        { class: "code-active" }
      );
      return DecorationSet.create(state.doc, [decoration]);
    };

    return [
      CodeHighlighting({
        name: this.name,
        lineNumbers: this.showLineNumbers,
      }),
      this.name === "code_fence" ? Mermaid({ editor: this.editor }) : undefined,
      new Plugin({
        key: new PluginKey("code-fence-split"),
        props: {
          handleTextInput: (view, _from, _to, text) => {
            if (text === "`") {
              const { state, dispatch } = view;
              return splitCodeBlockOnTripleBackticks(state, dispatch);
            }
            return false;
          },
        },
      }),
      new Plugin({
        key: new PluginKey("triple-click"),
        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              const { dispatch, state } = view;
              const {
                selection: { $from, $to },
              } = state;
              if (
                $from.sameParent($to) &&
                event.detail === 3 &&
                isInCode(view.state, { onlyBlock: true })
              ) {
                dispatch?.(
                  state.tr
                    .setSelection(
                      TextSelection.create(
                        state.doc,
                        findPreviousNewline($from),
                        findNextNewline($from)
                      )
                    )
                    .scrollIntoView()
                );

                event.preventDefault();
                return true;
              }

              return false;
            },
          },
        },
      }),
      new Plugin({
        key: new PluginKey("code-fence-active"),
        state: {
          init: (_, state) => createActiveCodeBlockDecoration(state),
          apply: (tr, pluginState, oldState, newState) => {
            // Only recompute if selection or document changed
            if (
              !tr.selectionSet &&
              !tr.docChanged &&
              !tr.getMeta(mermaidPluginKey)
            ) {
              return pluginState;
            }

            return createActiveCodeBlockDecoration(newState);
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
      // Collapse plugins - only on code_fence (not CodeBlock subclass)
      ...(this.name === "code_fence" ? this.collapsePlugins() : []),
    ].filter(Boolean) as Plugin[];
  }

  inputRules({ type }: { type: NodeType }) {
    return [
      textblockTypeInputRule(/^```([a-zA-Z0-9+#-]*)\s$/, type, (match) => {
        const language = match[1].toLowerCase();
        return {
          language: Object.prototype.hasOwnProperty.call(
            codeLanguages,
            language
          )
            ? language
            : (getRecentlyUsedCodeLanguage() ?? DEFAULT_LANGUAGE),
        };
      }),
    ];
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    // Fence content bypasses esc(), so when inside a table cell escape it here
    // so it cannot break out of the column.
    const content = state.inTable
      ? escapeRawTableCell(node.textContent)
      : node.textContent;

    // The fence must be longer than any backtick run in the content, or the
    // content could terminate the fence early when the markdown is parsed.
    const backticks = content.match(/`{3,}/g);
    const fence = "`".repeat(
      backticks ? Math.max(...backticks.map((run) => run.length)) + 1 : 3
    );

    state.write(
      fence +
        serializeFenceInfo({
          language: node.attrs.language,
          title: node.attrs.title,
          collapsed: node.attrs.collapsed,
        }) +
        "\n"
    );
    state.text(content, false);
    state.ensureNewLine();
    state.write(fence);
    state.closeBlock(node);
  }

  get markdownToken() {
    return "fence";
  }

  parseMarkdown() {
    return {
      block: "code_block",
      getAttrs: (tok: Token) => parseFenceInfo(tok.info),
      noCloseToken: true,
    };
  }
}
