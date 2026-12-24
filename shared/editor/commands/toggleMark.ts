import { toggleMark as pmToggleMark } from "prosemirror-commands";
import type { Mark, MarkType } from "prosemirror-model";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import type { Primitive } from "utility-types";
import { chainTransactions } from "../lib/chainTransactions";
import { getMarksBetween } from "../queries/getMarksBetween";
import { isMarkActive } from "../queries/isMarkActive";

const wordCharRegex = /[\p{L}\p{N}_]/u;

const ATOM_PLACEHOLDER = "￼";

/**
 * Inline media nodes whose ProseMirror marks are not persisted by y-prosemirror
 * (which drops marks on Y.XmlElement) and whose block-level DOM layout breaks
 * when wrapped in inline mark elements such as `<span data-text-color>`.
 */
const EXCLUDED_INLINE_MARK_NODES = new Set(["image"]);

/**
 * Adds a mark across `[from, to]` while skipping excluded inline media nodes
 * (such as `image`), preserving object identity of untouched image paragraphs
 * and keeping ProseMirror marks in sync with Yjs.
 *
 * @param tr the transaction to append `addMark` steps to.
 * @param from start document position.
 * @param to end document position.
 * @param mark the mark instance to apply.
 */
function addMarkSkippingExcludedNodes(
  tr: Transaction,
  from: number,
  to: number,
  mark: Mark
): void {
  let segmentStart: number | null = null;
  let segmentEnd: number | null = null;

  const flush = () => {
    if (
      segmentStart !== null &&
      segmentEnd !== null &&
      segmentStart < segmentEnd
    ) {
      tr.addMark(segmentStart, segmentEnd, mark);
    }
    segmentStart = null;
    segmentEnd = null;
  };

  tr.doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.isInline) {
      if (
        EXCLUDED_INLINE_MARK_NODES.has(node.type.name) ||
        !parent?.type.allowsMarkType(mark.type)
      ) {
        flush();
        return false;
      }

      const nodeFrom = Math.max(pos, from);
      const nodeTo = Math.min(pos + node.nodeSize, to);
      if (nodeFrom < nodeTo) {
        if (segmentStart === null) {
          segmentStart = nodeFrom;
        }
        segmentEnd = nodeTo;
      }
      return false;
    }

    if (node.isTextblock) {
      flush();
      if (!node.type.allowsMarkType(mark.type)) {
        return false;
      }
    }

    return true;
  });

  flush();
}

/**
 * If the selection is an empty cursor sitting inside a word (with word
 * characters on both sides) in a textblock that allows the given mark type,
 * returns the document positions spanning that word. Returns null otherwise —
 * including when the cursor is at the leading or trailing edge of a word,
 * since intent is ambiguous in those cases.
 */
function findWordRangeAtCursor(
  state: EditorState,
  type: MarkType
): { from: number; to: number } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) {
    return null;
  }
  const $cursor = selection.$cursor;
  if (!$cursor || !$cursor.parent.isTextblock) {
    return null;
  }
  if (!$cursor.parent.type.allowsMarkType(type)) {
    return null;
  }

  const parentStart = $cursor.start();
  const parentEnd = $cursor.end();
  const text = state.doc.textBetween(
    parentStart,
    parentEnd,
    undefined,
    ATOM_PLACEHOLDER
  );
  const offset = $cursor.pos - parentStart;

  const before = offset > 0 ? text[offset - 1] : "";
  const after = offset < text.length ? text[offset] : "";
  if (!wordCharRegex.test(before) || !wordCharRegex.test(after)) {
    return null;
  }

  let start = offset;
  let end = offset;
  while (start > 0 && wordCharRegex.test(text[start - 1])) {
    start--;
  }
  while (end < text.length && wordCharRegex.test(text[end])) {
    end++;
  }

  return { from: parentStart + start, to: parentStart + end };
}

function rangeHasMarkWithAttrs(
  state: EditorState,
  type: MarkType,
  attrs: Record<string, Primitive> | undefined,
  from: number,
  to: number
): boolean {
  if (!state.doc.rangeHasMark(from, to, type)) {
    return false;
  }
  if (!attrs) {
    return true;
  }
  return getMarksBetween(from, to, state).some(
    ({ mark }) =>
      mark.type === type &&
      Object.keys(attrs).every((key) => mark.attrs[key] === attrs[key])
  );
}

/**
 * Toggles a mark on the current selection, if the mark is already with
 * matching attributes it will remove the mark instead, if the mark is active
 * but with different attributes it will update the mark with the new attributes.
 *
 * When invoked with an empty cursor sitting inside a word (with word
 * characters on both sides), the mark is applied to that whole word without
 * altering the user's selection.
 *
 * @param type - The mark type to toggle.
 * @param attrs - The attributes to apply to the mark.
 * @returns A prosemirror command.
 */
export function toggleMark(
  type: MarkType,
  attrs?: Record<string, Primitive>
): Command {
  return (state, dispatch) => {
    const wordRange = findWordRangeAtCursor(state, type);
    if (wordRange) {
      const { from, to } = wordRange;
      const hasMatching = rangeHasMarkWithAttrs(state, type, attrs, from, to);

      if (dispatch) {
        const tr = state.tr.removeMark(from, to, type);
        if (!hasMatching) {
          tr.addMark(from, to, type.create(attrs));
        }
        dispatch(tr);
      }
      return true;
    }

    const { selection } = state;

    // Empty cursor outside a word toggles storedMarks via prosemirror-commands.
    if (selection.empty) {
      if (isMarkActive(type, attrs)(state)) {
        return pmToggleMark(type)(state, dispatch);
      }
      if (isMarkActive(type)(state)) {
        return chainTransactions(pmToggleMark(type), pmToggleMark(type, attrs))(
          state,
          dispatch
        );
      }
      return pmToggleMark(type, attrs)(state, dispatch);
    }

    const hasMatching = isMarkActive(type, attrs)(state);
    const hasAnyOfType = hasMatching || isMarkActive(type)(state);

    // Check applicability without touching excluded inline media nodes.
    let canApply = false;
    for (const range of selection.ranges) {
      const { $from, $to } = range;
      state.doc.nodesBetween($from.pos, $to.pos, (node, _pos, parent) => {
        if (canApply) {
          return false;
        }
        if (node.isInline) {
          if (
            !EXCLUDED_INLINE_MARK_NODES.has(node.type.name) &&
            parent?.type.allowsMarkType(type)
          ) {
            canApply = true;
          }
          return false;
        }
        if (node.isTextblock && !node.type.allowsMarkType(type)) {
          return false;
        }
        return true;
      });
      if (canApply) {
        break;
      }
    }

    if (!canApply && !hasAnyOfType) {
      return false;
    }

    if (dispatch) {
      const tr = state.tr;

      if (hasMatching) {
        for (const { $from, $to } of selection.ranges) {
          tr.removeMark($from.pos, $to.pos, type);
        }
      } else {
        if (hasAnyOfType) {
          for (const { $from, $to } of selection.ranges) {
            tr.removeMark($from.pos, $to.pos, type);
          }
        }

        const mark = type.create(attrs);
        for (const { $from, $to } of selection.ranges) {
          let from = $from.pos;
          let to = $to.pos;
          const start = $from.nodeAfter;
          const end = $to.nodeBefore;
          const spaceStart =
            start && start.isText
              ? (/^\s*/.exec(start.text ?? "")?.[0].length ?? 0)
              : 0;
          const spaceEnd =
            end && end.isText
              ? (/\s*$/.exec(end.text ?? "")?.[0].length ?? 0)
              : 0;
          if (from + spaceStart < to) {
            from += spaceStart;
            to -= spaceEnd;
          }
          addMarkSkippingExcludedNodes(tr, from, to, mark);
        }
      }

      if (tr.docChanged) {
        dispatch(tr.scrollIntoView());
      }
    }

    return true;
  };
}
