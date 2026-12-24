import { Plugin, PluginKey } from "prosemirror-state";
import {
  yUndoPlugin,
  yUndoPluginKey,
  undo,
  redo,
  undoCommand,
  redoCommand,
} from "y-prosemirror";
import * as Y from "yjs";
import Extension from "@shared/editor/lib/Extension";

const PROTECTED_CONTAINER_NODES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bullet_list",
  "ordered_list",
  "checkbox_list",
  "list_item",
  "checkbox_item",
  "code_block",
  "code_fence",
  "container_notice",
  "toggle_block",
  "toggle_block_head",
  "toggle_block_content",
  "table",
  "tr",
  "td",
  "th",
  "image",
  "video",
  "attachment",
  "embed",
]);

const installedUndoManagers = new WeakSet<Y.UndoManager>();

const deleteFilterPluginKey = new PluginKey("multiplayer-undo-delete-filter");

type YDeleteSet = Y.UndoManager["undoStack"][number]["insertions"];

function isIdInDeleteSet(
  deleteSet: YDeleteSet | null | undefined,
  id: Y.ID | null | undefined
): boolean {
  if (!deleteSet || !id) {
    return false;
  }

  const items = deleteSet.clients.get(id.client);
  if (!items) {
    return false;
  }

  for (const range of items) {
    if (id.clock >= range.clock && id.clock < range.clock + range.len) {
      return true;
    }
  }

  return false;
}

function getParentXmlElement(
  node: Y.Item | Y.AbstractType<unknown>
): Y.XmlElement | null {
  const parent = node instanceof Y.Item ? node.parent : node._item?.parent;
  return parent instanceof Y.XmlElement ? parent : null;
}

function isCellElement(el: Y.XmlElement | null): boolean {
  return el !== null && (el.nodeName === "td" || el.nodeName === "th");
}

function hasRemoteContent(
  type: Y.AbstractType<unknown>,
  localClientID: number
): boolean {
  // Check live attribute mutations on this element (e.g. cell background, alignment).
  for (const entry of type._map.values()) {
    if (!entry.deleted && entry.id.client !== localClientID) {
      return true;
    }
  }

  // Check live child items (text characters, nested nodes, embeds).
  for (let cur = type._start; cur !== null; cur = cur.right) {
    if (cur.deleted) {
      continue;
    }

    if (cur.id.client !== localClientID) {
      return true;
    }

    if (
      cur.content instanceof Y.ContentType &&
      hasRemoteContent(cur.content.type, localClientID)
    ) {
      return true;
    }
  }

  return false;
}

function hasInsertedTableColumnRemoteContent(
  table: Y.XmlElement,
  activeInsertions: YDeleteSet | null,
  localClientID: number
): boolean {
  if (!activeInsertions) {
    return hasRemoteContent(table, localClientID);
  }

  for (let rowItem = table._start; rowItem !== null; rowItem = rowItem.right) {
    if (rowItem.deleted || !(rowItem.content instanceof Y.ContentType)) {
      continue;
    }

    const row = rowItem.content.type;
    if (!(row instanceof Y.XmlElement) || row.nodeName !== "tr") {
      continue;
    }

    for (
      let cellItem = row._start;
      cellItem !== null;
      cellItem = cellItem.right
    ) {
      if (cellItem.deleted || !(cellItem.content instanceof Y.ContentType)) {
        continue;
      }

      const cell = cellItem.content.type;
      if (
        cell instanceof Y.XmlElement &&
        isCellElement(cell) &&
        isIdInDeleteSet(activeInsertions, cellItem.id) &&
        hasRemoteContent(cell, localClientID)
      ) {
        return true;
      }
    }
  }

  return false;
}

function shouldKeepTableCell(
  cell: Y.XmlElement,
  cellItem: Y.Item,
  activeInsertions: YDeleteSet | null,
  localClientID: number
): boolean {
  if (hasRemoteContent(cell, localClientID)) {
    return true;
  }

  const row = getParentXmlElement(cellItem);
  const table = row ? getParentXmlElement(row) : null;

  if (row && row.nodeName === "tr") {
    if (isIdInDeleteSet(activeInsertions, row._item?.id)) {
      if (hasRemoteContent(row, localClientID)) {
        return true;
      }

      if (
        table &&
        table.nodeName === "table" &&
        isIdInDeleteSet(activeInsertions, table._item?.id) &&
        hasRemoteContent(table, localClientID)
      ) {
        return true;
      }
    } else if (
      table &&
      table.nodeName === "table" &&
      hasInsertedTableColumnRemoteContent(
        table,
        activeInsertions,
        localClientID
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Installs a collaborative deleteFilter on a Yjs UndoManager so undoing or
 * discarding local edits never deletes a table, row, column, cell, or other
 * structural container that another collaborator has edited or added content to.
 *
 * @param undoManager - the Yjs UndoManager instance to protect.
 */
export function installCollaborativeDeleteFilter(
  undoManager: Y.UndoManager
): void {
  if (installedUndoManagers.has(undoManager)) {
    return;
  }
  installedUndoManagers.add(undoManager);

  let activeStack: Y.UndoManager["undoStack"] | null = null;
  let activeStackSnapshot: Y.UndoManager["undoStack"] | null = null;

  const getActiveInsertions = (): YDeleteSet | null => {
    if (!activeStack || !activeStackSnapshot) {
      return null;
    }

    return activeStackSnapshot[activeStack.length]?.insertions ?? null;
  };

  const originalUndo = undoManager.undo.bind(undoManager);
  undoManager.undo = () => {
    activeStack = undoManager.undoStack;
    activeStackSnapshot = [...undoManager.undoStack];
    try {
      return originalUndo();
    } finally {
      activeStack = null;
      activeStackSnapshot = null;
    }
  };

  const originalRedo = undoManager.redo.bind(undoManager);
  undoManager.redo = () => {
    activeStack = undoManager.redoStack;
    activeStackSnapshot = [...undoManager.redoStack];
    try {
      return originalRedo();
    } finally {
      activeStack = null;
      activeStackSnapshot = null;
    }
  };

  undoManager.deleteFilter = (item: Y.Item) => {
    if (!(item instanceof Y.Item) || !(item.content instanceof Y.ContentType)) {
      return true;
    }

    const type = item.content.type;
    if (type instanceof Y.Text) {
      return type._length === 0;
    }

    if (!(type instanceof Y.XmlElement)) {
      return true;
    }

    const localClientID = undoManager.doc.clientID;
    const activeInsertions = getActiveInsertions();

    if (type.nodeName === "table") {
      return type._length === 0 && !hasRemoteContent(type, localClientID);
    }

    if (type.nodeName === "tr") {
      if (hasRemoteContent(type, localClientID)) {
        return false;
      }

      const table = getParentXmlElement(item);
      if (
        table &&
        table.nodeName === "table" &&
        isIdInDeleteSet(activeInsertions, table._item?.id) &&
        hasRemoteContent(table, localClientID)
      ) {
        return false;
      }

      return type._length === 0;
    }

    if (isCellElement(type)) {
      if (shouldKeepTableCell(type, item, activeInsertions, localClientID)) {
        return false;
      }

      return type._length === 0;
    }

    const parent = getParentXmlElement(item);

    // Never leave a live table cell with zero block children (violates `block+`).
    if (parent && isCellElement(parent)) {
      if (type._length > 0 || hasRemoteContent(type, localClientID)) {
        return false;
      }

      const parentWillStay =
        !parent._item ||
        !isIdInDeleteSet(activeInsertions, parent._item.id) ||
        shouldKeepTableCell(
          parent,
          parent._item,
          activeInsertions,
          localClientID
        );

      if (parentWillStay && parent._length <= 1) {
        return false;
      }

      return true;
    }

    // Keep required toggle block structure intact when remote content is inside.
    if (
      parent &&
      parent.nodeName === "toggle_block" &&
      (type.nodeName === "toggle_block_head" ||
        type.nodeName === "toggle_block_content") &&
      isIdInDeleteSet(activeInsertions, parent._item?.id) &&
      hasRemoteContent(parent, localClientID)
    ) {
      return false;
    }

    if (PROTECTED_CONTAINER_NODES.has(type.nodeName)) {
      return type._length === 0 && !hasRemoteContent(type, localClientID);
    }

    return true;
  };
}

/**
 * Creates the Yjs undo plugin paired with the collaborative deleteFilter plugin
 * that protects containers holding remote collaborator edits.
 *
 * @returns ProseMirror plugins for collaborative undo/redo.
 */
export function createCollaborativeUndoPlugins(): Plugin[] {
  return [
    yUndoPlugin(),
    new Plugin({
      key: deleteFilterPluginKey,
      state: {
        init: (_config, state) => {
          const undoManager = yUndoPluginKey.getState(state)?.undoManager;
          if (undoManager) {
            installCollaborativeDeleteFilter(undoManager);
          }
          return null;
        },
        apply: (_tr, value) => value,
      },
    }),
  ];
}

/**
 * Undo and redo for collaborative documents, backed by the Yjs undo manager.
 * Must be registered after the Multiplayer extension, whose sync plugin it
 * depends on. It is not created in read-only mode, so the undo manager is
 * created fresh when the editor becomes editable.
 */
export class MultiplayerUndo extends Extension {
  get name() {
    return "multiplayerUndo";
  }

  get plugins() {
    return createCollaborativeUndoPlugins();
  }

  commands() {
    return {
      undo: () => undo,
      redo: () => redo,
    };
  }

  keys() {
    return {
      "Mod-z": undoCommand,
      "Mod-y": redoCommand,
      "Shift-Mod-z": redoCommand,
    };
  }
}
