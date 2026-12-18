import type { NavigationNode } from "../types";

/**
 * Location metadata stored on `documents.move` events so history views can
 * display where a document was moved from and to.
 */
export interface DocumentMoveLocationData {
  /** Breadcrumb path before the move (e.g. "Engineering / Guides"). */
  sourcePath?: string;
  /** Breadcrumb path after the move (e.g. "Product / Specs"). */
  destinationPath?: string;
  /** Zero-based sibling index before the move. */
  fromIndex?: number;
  /** Zero-based sibling index after the move. */
  toIndex?: number;
}

/**
 * Finds the ancestor title chain from the root of a collection's document
 * structure down to `targetId` (inclusive).
 *
 * @param nodes the collection's navigation tree.
 * @param targetId the ID of the parent document to locate.
 * @returns the ordered titles ending with `targetId`, or null if not found.
 */
function findTitlePath(
  nodes: NavigationNode[],
  targetId: string
): string[] | null {
  for (const node of nodes) {
    const label = node.title || "Untitled";
    if (node.id === targetId) {
      return [label];
    }
    if (node.children?.length) {
      const childPath = findTitlePath(node.children, targetId);
      if (childPath) {
        return [label, ...childPath];
      }
    }
  }
  return null;
}

/**
 * Builds a human-readable breadcrumb path for a document's location within a
 * collection hierarchy (e.g. `"Engineering / Guides / Onboarding"`).
 *
 * @param options the collection name, tree structure, parent document ID, and optional fallback parent title.
 * @returns the formatted location path, or undefined if no collection name is available.
 */
export function buildMoveLocationPath({
  collectionName,
  structure,
  parentDocumentId,
  fallbackParentTitle,
}: {
  collectionName?: string | null;
  structure?: NavigationNode[] | null;
  parentDocumentId?: string | null;
  fallbackParentTitle?: string | null;
}): string | undefined {
  if (!collectionName) {
    return undefined;
  }

  const segments: string[] = [collectionName];

  if (parentDocumentId) {
    const ancestorTitles = structure
      ? findTitlePath(structure, parentDocumentId)
      : null;

    if (ancestorTitles?.length) {
      segments.push(...ancestorTitles);
    } else if (fallbackParentTitle) {
      segments.push(fallbackParentTitle);
    }
  }

  return segments.join(" / ");
}

/**
 * Finds the zero-based sibling index of `documentId` within `parentDocumentId`
 * (or the root list when `parentDocumentId` is null/undefined).
 *
 * @param structure the collection's document structure tree.
 * @param documentId the document ID to locate.
 * @param parentDocumentId the expected parent document ID, or null for root.
 * @returns the zero-based index if found, otherwise undefined.
 */
export function findDocumentIndexInStructure(
  structure: NavigationNode[] | null | undefined,
  documentId: string,
  parentDocumentId?: string | null
): number | undefined {
  if (!structure) {
    return undefined;
  }

  if (!parentDocumentId) {
    const index = structure.findIndex((node) => node.id === documentId);
    return index === -1 ? undefined : index;
  }

  const findChildrenOf = (
    nodes: NavigationNode[],
    parentId: string
  ): NavigationNode[] | undefined => {
    for (const node of nodes) {
      if (node.id === parentId) {
        return node.children;
      }
      if (node.children?.length) {
        const found = findChildrenOf(node.children, parentId);
        if (found) {
          return found;
        }
      }
    }
    return undefined;
  };

  const siblings = findChildrenOf(structure, parentDocumentId);
  if (!siblings) {
    return undefined;
  }

  const index = siblings.findIndex((node) => node.id === documentId);
  return index === -1 ? undefined : index;
}

/**
 * Safely extracts move location metadata from an `Event.data` payload.
 *
 * @param data the raw event data object.
 * @returns validated move location fields.
 */
export function parseMoveEventData(data: unknown): DocumentMoveLocationData {
  if (!data || typeof data !== "object") {
    return {};
  }

  const record = data as Record<string, unknown>;
  const result: DocumentMoveLocationData = {};

  if (typeof record.sourcePath === "string" && record.sourcePath.length > 0) {
    result.sourcePath = record.sourcePath;
  }
  if (
    typeof record.destinationPath === "string" &&
    record.destinationPath.length > 0
  ) {
    result.destinationPath = record.destinationPath;
  }
  if (
    typeof record.fromIndex === "number" &&
    Number.isInteger(record.fromIndex) &&
    record.fromIndex >= 0
  ) {
    result.fromIndex = record.fromIndex;
  }
  if (
    typeof record.toIndex === "number" &&
    Number.isInteger(record.toIndex) &&
    record.toIndex >= 0
  ) {
    result.toIndex = record.toIndex;
  }

  return result;
}
