import type { NavigationNode } from "@shared/types";
import type Collection from "~/models/Collection";
import type Document from "~/models/Document";

/**
 * Counts the total number of nodes in a navigation node forest, including roots
 * and all nested descendants.
 *
 * @param nodes the root navigation nodes.
 * @returns the total node count.
 */
export function countNavigationNodes(nodes: NavigationNode[]): number {
  let total = 0;

  const walk = (list: NavigationNode[]) => {
    for (const node of list) {
      total += 1;
      if (node.children?.length) {
        walk(node.children);
      }
    }
  };

  walk(nodes);
  return total;
}

/**
 * Counts all nested descendant nodes strictly below the given root nodes.
 *
 * @param nodes the root navigation nodes.
 * @returns the number of descendants.
 */
export function countNavigationNodeDescendants(
  nodes: NavigationNode[]
): number {
  return Math.max(0, countNavigationNodes(nodes) - nodes.length);
}

/**
 * Collects every node ID present in a navigation node forest.
 *
 * @param nodes the root navigation nodes.
 * @returns a set of all node IDs in the forest.
 */
export function collectNavigationNodeIds(nodes: NavigationNode[]): Set<string> {
  const ids = new Set<string>();

  const walk = (list: NavigationNode[]) => {
    for (const node of list) {
      ids.add(node.id);
      if (node.children?.length) {
        walk(node.children);
      }
    }
  };

  walk(nodes);
  return ids;
}

/**
 * Builds the full NavigationNode subtree for a single document, preferring the
 * collection's loaded `documentStructure` and falling back to store documents
 * linked by `parentDocumentId`.
 *
 * @param document the root document.
 * @param collection the document's collection, if available.
 * @param storeDocuments optional loaded documents used as fallback when collection structure is unavailable.
 * @returns the navigation node tree rooted at `document`.
 */
export function buildDocumentNavigationTree(
  document: Document,
  collection?: Collection,
  storeDocuments: Document[] = []
): NavigationNode {
  const fromCollection = collection?.findDocumentNode(document.id);
  if (fromCollection) {
    return fromCollection;
  }

  const childrenByParent = new Map<string, Document[]>();
  for (const candidate of storeDocuments) {
    if (!candidate.parentDocumentId) {
      continue;
    }
    if (candidate.isDeleted !== document.isDeleted) {
      continue;
    }
    if (candidate.isArchived !== document.isArchived) {
      continue;
    }
    const siblings = childrenByParent.get(candidate.parentDocumentId) ?? [];
    siblings.push(candidate);
    childrenByParent.set(candidate.parentDocumentId, siblings);
  }

  const visited = new Set<string>();

  const buildNode = (doc: Document): NavigationNode => {
    visited.add(doc.id);
    const children = (childrenByParent.get(doc.id) ?? [])
      .filter((child) => !visited.has(child.id))
      .map(buildNode);

    return {
      id: doc.id,
      title: doc.title,
      url: doc.path,
      icon: doc.icon ?? undefined,
      color: doc.color ?? undefined,
      children,
    };
  };

  return buildNode(document);
}

/**
 * Builds a deduplicated forest of NavigationNodes for one or more selected
 * documents. Any selected document that already appears as a descendant of
 * another selected document is omitted as a duplicate root.
 *
 * @param documents the selected documents.
 * @param getCollection lookup function returning a collection by ID.
 * @param storeDocuments optional loaded documents used as fallback.
 * @returns the deduplicated navigation node trees.
 */
export function buildDocumentForestForDialog(
  documents: Document[],
  getCollection: (collectionId: string) => Collection | undefined,
  storeDocuments: Document[] = []
): NavigationNode[] {
  const trees = documents.map((document) =>
    buildDocumentNavigationTree(
      document,
      document.collectionId ? getCollection(document.collectionId) : undefined,
      storeDocuments
    )
  );

  // Collect all descendant IDs across all trees so a selected child isn't also
  // listed separately at the top level.
  const descendantIds = new Set<string>();
  for (const tree of trees) {
    for (const id of collectNavigationNodeIds(tree.children)) {
      descendantIds.add(id);
    }
  }

  return trees.filter((tree) => !descendantIds.has(tree.id));
}

export interface StructuredDocumentNode {
  document: Document;
  children: StructuredDocumentNode[];
}

export interface StructuredDocumentGroup {
  /** Collection ID, or null for documents without a collection (e.g. detached drafts). */
  collectionId: string | null;
  /** The collection model, if loaded in store. */
  collection?: Collection;
  /** Whether the group represents a deleted collection even if not yet loaded. */
  isCollectionDeleted: boolean;
  /** Root document tree nodes in this collection group. */
  roots: StructuredDocumentNode[];
  /** Total number of documents in this group (including nested children). */
  totalDocuments: number;
}

/**
 * Groups a flat list of documents (such as Trash or Archive items) by
 * collection and reconstructs their parent-child hierarchy using
 * `parentDocumentId`, while also preserving any listed collections that have no
 * matching documents in the current slice.
 *
 * @param documents the documents to organize into structural trees.
 * @param collections optional collections to include as groups (e.g. deleted or archived collections).
 * @param getCollection optional lookup to resolve collections by ID.
 * @returns structured groups ordered by most recently modified collection/document.
 */
export function buildStructuredDocumentGroups(
  documents: Document[],
  collections: Collection[] = [],
  getCollection?: (collectionId: string) => Collection | undefined
): StructuredDocumentGroup[] {
  const docsByCollection = new Map<string | null, Document[]>();

  for (const document of documents) {
    const key = document.collectionId ?? null;
    const list = docsByCollection.get(key) ?? [];
    list.push(document);
    docsByCollection.set(key, list);
  }

  const orderedKeys: (string | null)[] = [];
  const seenKeys = new Set<string | null>();

  // First include explicit collections (e.g. deleted/archived collections) so
  // empty deleted collections still appear and can be restored.
  for (const collection of collections) {
    if (!seenKeys.has(collection.id)) {
      seenKeys.add(collection.id);
      orderedKeys.push(collection.id);
    }
  }

  // Then include any collection groups represented by the documents.
  for (const document of documents) {
    const key = document.collectionId ?? null;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      orderedKeys.push(key);
    }
  }

  const explicitCollectionMap = new Map(
    collections.map((collection) => [collection.id, collection])
  );

  return orderedKeys.map((collectionId) => {
    const groupDocs = docsByCollection.get(collectionId) ?? [];
    const collection = collectionId
      ? (explicitCollectionMap.get(collectionId) ??
        getCollection?.(collectionId))
      : undefined;

    const nodeById = new Map<string, StructuredDocumentNode>();
    for (const doc of groupDocs) {
      nodeById.set(doc.id, { document: doc, children: [] });
    }

    const roots: StructuredDocumentNode[] = [];

    for (const doc of groupDocs) {
      const node = nodeById.get(doc.id);
      if (!node) {
        continue;
      }

      const parentNode = doc.parentDocumentId
        ? nodeById.get(doc.parentDocumentId)
        : undefined;

      if (parentNode && !createsCycle(parentNode, doc.id, nodeById)) {
        parentNode.children.push(node);
      } else {
        roots.push(node);
      }
    }

    const isCollectionDeleted =
      !!collection?.isDeleted ||
      groupDocs.some((doc) => doc.isCollectionDeleted);

    return {
      collectionId,
      collection,
      isCollectionDeleted,
      roots,
      totalDocuments: groupDocs.length,
    };
  });
}

function createsCycle(
  parentNode: StructuredDocumentNode,
  candidateChildId: string,
  nodeById: Map<string, StructuredDocumentNode>
): boolean {
  let cursor: StructuredDocumentNode | undefined = parentNode;
  const visited = new Set<string>();

  while (cursor) {
    if (cursor.document.id === candidateChildId) {
      return true;
    }
    if (visited.has(cursor.document.id)) {
      return true;
    }
    visited.add(cursor.document.id);
    const parentId: string | null | undefined =
      cursor.document.parentDocumentId;
    cursor = parentId ? nodeById.get(parentId) : undefined;
  }

  return false;
}
