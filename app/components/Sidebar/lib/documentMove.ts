import type { NavigationNode } from "@shared/types";

/** Represents a document being moved via drag-and-drop. */
export interface MovableDocumentItem {
  id: string;
  title: string;
  collectionId: string;
  node?: NavigationNode;
}

/** Describes the destination of a drag-and-drop move operation. */
export interface MoveDestination {
  collectionId: string;
  parentDocumentId?: string | null;
  index?: number;
}

/** Resolved position of a document inside a collection tree. */
export interface TreeNodeLocation {
  collectionId: string;
  parentDocumentId: string | null;
  index: number;
  ancestorIds: string[];
  ancestorTitles: string[];
  node: NavigationNode;
}

/** A single API call to `/documents.move`. */
export interface DocumentMoveStep {
  documentId: string;
  title: string;
  collectionId: string;
  parentDocumentId: string | null;
  index?: number;
}

/** A planned move step paired with its exact inverse undo step. */
export interface PlannedMoveEntry {
  forward: DocumentMoveStep;
  undo: DocumentMoveStep;
}

interface SimulatedNode {
  id: string;
  title: string;
  children: SimulatedNode[];
}

/**
 * Finds a document's parent, 0-based sibling index, and ancestor chain inside
 * a collection's navigation tree.
 *
 * @param nodes the root navigation nodes of a collection.
 * @param collectionId the collection ID owning the tree.
 * @param documentId the document ID to locate.
 * @returns the resolved location, or null if not found.
 */
export function findNodeLocationInTree(
  nodes: NavigationNode[],
  collectionId: string,
  documentId: string
): TreeNodeLocation | null {
  const search = (
    list: NavigationNode[],
    parentDocumentId: string | null,
    ancestorIds: string[],
    ancestorTitles: string[]
  ): TreeNodeLocation | null => {
    for (let index = 0; index < list.length; index += 1) {
      const node = list[index];
      if (node.id === documentId) {
        return {
          collectionId,
          parentDocumentId,
          index,
          ancestorIds,
          ancestorTitles,
          node,
        };
      }
      if (node.children.length > 0) {
        const found = search(
          node.children,
          node.id,
          [...ancestorIds, node.id],
          [...ancestorTitles, node.title]
        );
        if (found) {
          return found;
        }
      }
    }
    return null;
  };

  return search(nodes, null, [], []);
}

/**
 * Counts all descendant documents under a navigation node.
 *
 * @param node the navigation node to inspect.
 * @returns total number of nested descendant documents.
 */
export function countDescendantDocuments(node?: NavigationNode | null): number {
  if (!node || !node.children.length) {
    return 0;
  }
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendantDocuments(child);
  }
  return count;
}

/**
 * Removes any selected document whose ancestor is also selected in the same
 * batch so moving a parent + child keeps the child nested inside the parent.
 * Also orders items by their tree traversal order within each collection.
 *
 * @param items the selected documents to normalize.
 * @param collectionTrees map of collection ID to root NavigationNode[].
 * @returns deduplicated, descendant-pruned items in deterministic tree order.
 */
export function normalizeMovedItems<T extends MovableDocumentItem>(
  items: T[],
  collectionTrees: ReadonlyMap<string, NavigationNode[]>
): T[] {
  const uniqueMap = new Map<string, T>();
  for (const item of items) {
    if (!uniqueMap.has(item.id)) {
      uniqueMap.set(item.id, item);
    }
  }
  const uniqueItems = Array.from(uniqueMap.values());
  const selectedIdSet = new Set(uniqueMap.keys());

  // Build DFS order index per collection so items move in visual tree order.
  const orderMap = new Map<string, number>();
  let seq = 0;
  for (const nodes of collectionTrees.values()) {
    const walk = (list: NavigationNode[]) => {
      for (const node of list) {
        orderMap.set(node.id, seq++);
        if (node.children.length > 0) {
          walk(node.children);
        }
      }
    };
    walk(nodes);
  }

  const pruned = uniqueItems.filter((item) => {
    const tree = collectionTrees.get(item.collectionId);
    if (!tree) {
      return true;
    }
    const location = findNodeLocationInTree(tree, item.collectionId, item.id);
    if (!location) {
      return true;
    }
    return !location.ancestorIds.some((ancestorId) =>
      selectedIdSet.has(ancestorId)
    );
  });

  return pruned.sort((a, b) => {
    const orderA = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const orderB = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });
}

/**
 * Checks whether moving the given items to `destination` would result in no
 * structural change (single document dropped onto its current position).
 *
 * @param items the pruned items to move.
 * @param destination the target collection, parent, and optional index.
 * @param collectionTrees map of collection ID to root NavigationNode[].
 * @returns true if the move is a no-op.
 */
export function isNoOpMove(
  items: MovableDocumentItem[],
  destination: MoveDestination,
  collectionTrees: ReadonlyMap<string, NavigationNode[]>
): boolean {
  if (items.length !== 1) {
    return false;
  }

  const item = items[0];
  const tree = collectionTrees.get(item.collectionId);
  if (!tree) {
    return false;
  }

  const current = findNodeLocationInTree(tree, item.collectionId, item.id);
  if (!current) {
    return false;
  }

  const targetParentId = destination.parentDocumentId ?? null;
  if (
    current.collectionId !== destination.collectionId ||
    current.parentDocumentId !== targetParentId
  ) {
    return false;
  }

  if (destination.index === undefined) {
    return true;
  }

  return (
    destination.index === current.index ||
    destination.index === current.index + 1
  );
}

function cloneTree(nodes: NavigationNode[]): SimulatedNode[] {
  return nodes.map((node) => ({
    id: node.id,
    title: node.title,
    children: cloneTree(node.children),
  }));
}

function findSimulatedLocation(
  trees: Map<string, SimulatedNode[]>,
  documentId: string
): {
  collectionId: string;
  parentDocumentId: string | null;
  index: number;
  node: SimulatedNode;
} | null {
  for (const [collectionId, roots] of trees.entries()) {
    const search = (
      list: SimulatedNode[],
      parentDocumentId: string | null
    ): {
      collectionId: string;
      parentDocumentId: string | null;
      index: number;
      node: SimulatedNode;
    } | null => {
      for (let index = 0; index < list.length; index += 1) {
        const node = list[index];
        if (node.id === documentId) {
          return { collectionId, parentDocumentId, index, node };
        }
        const found = search(node.children, node.id);
        if (found) {
          return found;
        }
      }
      return null;
    };

    const found = search(roots, null);
    if (found) {
      return found;
    }
  }
  return null;
}

function getSimulatedChildren(
  trees: Map<string, SimulatedNode[]>,
  collectionId: string,
  parentDocumentId: string | null
): SimulatedNode[] {
  let roots = trees.get(collectionId);
  if (!roots) {
    roots = [];
    trees.set(collectionId, roots);
  }
  if (!parentDocumentId) {
    return roots;
  }
  const parentLoc = findSimulatedLocation(trees, parentDocumentId);
  return parentLoc ? parentLoc.node.children : roots;
}

/**
 * Simulates server-side `documentMover` splice semantics on `trees`, returning
 * the exact landed index in the destination list.
 */
function applySimulatedMove(
  trees: Map<string, SimulatedNode[]>,
  step: DocumentMoveStep
): {
  previousCollectionId: string;
  previousParentDocumentId: string | null;
  previousIndex: number;
  landedIndex: number;
} | null {
  const current = findSimulatedLocation(trees, step.documentId);
  if (!current) {
    return null;
  }

  const sourceList = getSimulatedChildren(
    trees,
    current.collectionId,
    current.parentDocumentId
  );
  const [removed] = sourceList.splice(current.index, 1);

  const sameParent =
    current.collectionId === step.collectionId &&
    current.parentDocumentId === step.parentDocumentId;
  const targetList = getSimulatedChildren(
    trees,
    step.collectionId,
    step.parentDocumentId
  );

  let toIndex: number;
  if (step.index !== undefined) {
    toIndex =
      sameParent && current.index < step.index ? step.index - 1 : step.index;
    toIndex = Math.max(0, Math.min(toIndex, targetList.length));
  } else {
    toIndex = targetList.length;
  }

  targetList.splice(toIndex, 0, removed);

  return {
    previousCollectionId: current.collectionId,
    previousParentDocumentId: current.parentDocumentId,
    previousIndex: current.index,
    landedIndex: toIndex,
  };
}

/**
 * Builds an exact sequential forward move plan and its exact LIFO undo plan
 * matching `server/commands/documentMover.ts` splice semantics.
 *
 * @param items the normalized documents to move (in tree order, descendants pruned).
 * @param destination target collection, parent, and optional insertion index.
 * @param collectionTrees snapshot of affected collections' `documents` trees.
 * @returns paired forward and undo move steps.
 */
export function buildMovePlan(
  items: MovableDocumentItem[],
  destination: MoveDestination,
  collectionTrees: ReadonlyMap<string, NavigationNode[]>,
  fallbackParentIds?: ReadonlyMap<string, string | null>
): PlannedMoveEntry[] {
  const simulated = new Map<string, SimulatedNode[]>();
  for (const [collectionId, nodes] of collectionTrees.entries()) {
    simulated.set(collectionId, cloneTree(nodes));
  }

  const targetParentId = destination.parentDocumentId ?? null;
  let insertionIndex = destination.index;

  const history: Array<{
    forward: DocumentMoveStep;
    previousCollectionId: string;
    previousParentDocumentId: string | null;
    previousIndex: number;
  }> = [];

  for (const item of items) {
    const current = findSimulatedLocation(simulated, item.id);
    const sameParent =
      !!current &&
      current.collectionId === destination.collectionId &&
      current.parentDocumentId === targetParentId;

    const moveIndex = insertionIndex;
    const forward: DocumentMoveStep = {
      documentId: item.id,
      title: item.title,
      collectionId: destination.collectionId,
      parentDocumentId: targetParentId,
      ...(moveIndex !== undefined ? { index: moveIndex } : {}),
    };

    const applied = applySimulatedMove(simulated, forward);

    if (insertionIndex !== undefined) {
      if (!(sameParent && current && current.index < insertionIndex)) {
        insertionIndex += 1;
      }
    }

    history.push({
      forward,
      previousCollectionId: applied?.previousCollectionId ?? item.collectionId,
      previousParentDocumentId:
        applied?.previousParentDocumentId ??
        fallbackParentIds?.get(item.id) ??
        null,
      previousIndex: applied?.previousIndex ?? 0,
    });
  }

  // Compute exact LIFO undo steps by stepping backwards on the simulated tree.
  const undoStepsByForwardIndex = new Map<number, DocumentMoveStep>();
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const record = history[i];
    const current = findSimulatedLocation(simulated, record.forward.documentId);
    const sameParent =
      !!current &&
      current.collectionId === record.previousCollectionId &&
      current.parentDocumentId === record.previousParentDocumentId;

    // Compensate for server `fromIndex < index ? index - 1 : index` when
    // moving a document back to a higher index in the same parent.
    const undoIndex =
      sameParent && current && current.index < record.previousIndex
        ? record.previousIndex + 1
        : record.previousIndex;

    const undoStep: DocumentMoveStep = {
      documentId: record.forward.documentId,
      title: record.forward.title,
      collectionId: record.previousCollectionId,
      parentDocumentId: record.previousParentDocumentId,
      index: undoIndex,
    };

    applySimulatedMove(simulated, undoStep);
    undoStepsByForwardIndex.set(i, undoStep);
  }

  return history.map((record, idx) => ({
    forward: record.forward,
    undo: undoStepsByForwardIndex.get(idx)!,
  }));
}

/**
 * Formats a breadcrumb path string from a collection name and optional parent
 * ancestor document titles.
 *
 * @param collectionName the collection display name.
 * @param ancestorTitles titles of parent documents from root to immediate parent.
 * @returns a formatted path string such as `"Engineering / Architecture"`.
 */
export function formatBreadcrumbPath(
  collectionName: string | undefined,
  ancestorTitles: string[]
): string {
  const parts = [
    ...(collectionName ? [collectionName] : []),
    ...ancestorTitles.filter(Boolean),
  ];
  return parts.join(" / ");
}

/**
 * Describes a document's current source location path in the collection tree.
 *
 * @param item the document being moved.
 * @param collectionName the display name of the document's collection.
 * @param collectionNodes the collection's navigation tree.
 * @returns a human-readable source path.
 */
export function describeSourceLocation(
  item: MovableDocumentItem,
  collectionName: string | undefined,
  collectionNodes: NavigationNode[] | undefined
): string {
  const location = collectionNodes
    ? findNodeLocationInTree(collectionNodes, item.collectionId, item.id)
    : null;
  return (
    formatBreadcrumbPath(collectionName, location?.ancestorTitles ?? []) ||
    collectionName ||
    ""
  );
}

/**
 * Describes a destination location path, including relative placement when an
 * explicit insertion index is provided.
 *
 * @param destination the target collection, parent document, and optional index.
 * @param collectionName the display name of the destination collection.
 * @param collectionNodes the destination collection's navigation tree.
 * @param labels localized labels for relative positions.
 * @returns a human-readable destination path string.
 */
export function describeDestinationLocation(
  destination: MoveDestination,
  collectionName: string | undefined,
  collectionNodes: NavigationNode[] | undefined,
  labels: {
    topLabel: string;
    afterLabel: (siblingTitle: string) => string;
  }
): string {
  const parentLocation =
    destination.parentDocumentId && collectionNodes
      ? findNodeLocationInTree(
          collectionNodes,
          destination.collectionId,
          destination.parentDocumentId
        )
      : null;

  const ancestorTitles = parentLocation
    ? [...parentLocation.ancestorTitles, parentLocation.node.title]
    : [];
  const basePath = formatBreadcrumbPath(collectionName, ancestorTitles);

  if (destination.index === undefined) {
    return basePath;
  }

  if (destination.index === 0) {
    return basePath ? `${basePath} (${labels.topLabel})` : labels.topLabel;
  }

  const targetSiblings = destination.parentDocumentId
    ? (parentLocation?.node.children ?? [])
    : (collectionNodes ?? []);
  const precedingSibling = targetSiblings[destination.index - 1];

  if (precedingSibling?.title) {
    const afterText = labels.afterLabel(precedingSibling.title);
    return basePath ? `${basePath} (${afterText})` : afterText;
  }

  return basePath;
}
