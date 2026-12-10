import type { NavigationNode } from "@shared/types";
import stores from "~/stores";
import {
  buildDocumentForestForDialog,
  buildDocumentNavigationTree,
  buildStructuredDocumentGroups,
  countNavigationNodeDescendants,
  countNavigationNodes,
} from "./documentTree";

describe("documentTree utilities", () => {
  beforeEach(() => {
    stores.documents.clear();
    stores.collections.clear();
  });

  it("counts total nodes and nested descendants accurately", () => {
    const tree: NavigationNode[] = [
      {
        id: "root",
        title: "Root",
        url: "/doc/root",
        children: [
          {
            id: "child-1",
            title: "Child 1",
            url: "/doc/child-1",
            children: [
              {
                id: "grandchild-1",
                title: "Grandchild 1",
                url: "/doc/grandchild-1",
                children: [],
              },
            ],
          },
          {
            id: "child-2",
            title: "Child 2",
            url: "/doc/child-2",
            children: [],
          },
        ],
      },
    ];

    expect(countNavigationNodes(tree)).toBe(4);
    expect(countNavigationNodeDescendants(tree)).toBe(3);
  });

  it("builds document tree from collection documentStructure when available", () => {
    const collection = stores.collections.add({
      id: "col-1",
      name: "Engineering",
      sort: { field: "index", direction: "asc" },
      documents: [
        {
          id: "doc-root",
          title: "Root",
          url: "/doc/root",
          children: [
            {
              id: "doc-child",
              title: "Child",
              url: "/doc/child",
              children: [
                {
                  id: "doc-grandchild",
                  title: "Grandchild",
                  url: "/doc/grandchild",
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });
    const rootDoc = stores.documents.add({
      id: "doc-root",
      title: "Root",
      path: "/doc/root",
      collectionId: collection.id,
    });

    const node = buildDocumentNavigationTree(rootDoc, collection);
    expect(node.id).toBe("doc-root");
    expect(node.children.map((c) => c.id)).toEqual(["doc-child"]);
    expect(node.children[0].children.map((c) => c.id)).toEqual([
      "doc-grandchild",
    ]);
  });

  it("falls back to store documents when collection structure is unavailable", () => {
    const root = stores.documents.add({
      id: "doc-a",
      title: "Root A",
      path: "/doc/a",
      collectionId: "col-missing",
    });
    const child = stores.documents.add({
      id: "doc-b",
      title: "Child B",
      path: "/doc/b",
      collectionId: "col-missing",
      parentDocumentId: root.id,
    });
    const grandchild = stores.documents.add({
      id: "doc-c",
      title: "Grandchild C",
      path: "/doc/c",
      collectionId: "col-missing",
      parentDocumentId: child.id,
    });

    const tree = buildDocumentNavigationTree(root, undefined, [
      root,
      child,
      grandchild,
    ]);
    expect(tree.children.map((c) => c.id)).toEqual([child.id]);
    expect(tree.children[0].children.map((c) => c.id)).toEqual([grandchild.id]);
  });

  it("deduplicates selected child documents already inside a selected parent subtree", () => {
    const collection = stores.collections.add({
      id: "col-2",
      name: "Product",
      sort: { field: "index", direction: "asc" },
      documents: [
        {
          id: "parent",
          title: "Parent",
          url: "/doc/parent",
          children: [
            {
              id: "child",
              title: "Child",
              url: "/doc/child",
              children: [],
            },
          ],
        },
        {
          id: "sibling",
          title: "Sibling",
          url: "/doc/sibling",
          children: [],
        },
      ],
    });
    const parent = stores.documents.add({
      id: "parent",
      title: "Parent",
      path: "/doc/parent",
      collectionId: collection.id,
    });
    const child = stores.documents.add({
      id: "child",
      title: "Child",
      path: "/doc/child",
      collectionId: collection.id,
      parentDocumentId: parent.id,
    });
    const sibling = stores.documents.add({
      id: "sibling",
      title: "Sibling",
      path: "/doc/sibling",
      collectionId: collection.id,
    });

    const forest = buildDocumentForestForDialog(
      [parent, child, sibling],
      (id) => stores.collections.get(id)
    );
    expect(forest.map((n) => n.id)).toEqual(["parent", "sibling"]);
    expect(forest[0].children.map((n) => n.id)).toEqual(["child"]);
  });

  it("groups deleted documents by collection and nests children under parents while preserving empty deleted collections", () => {
    const deletedCol = stores.collections.add({
      id: "col-del",
      name: "Deleted Collection",
      deletedAt: "2026-09-01T00:00:00.000Z",
    });
    const emptyDeletedCol = stores.collections.add({
      id: "col-empty-del",
      name: "Empty Deleted Collection",
      deletedAt: "2026-09-02T00:00:00.000Z",
    });
    const activeCol = stores.collections.add({
      id: "col-active",
      name: "Active Collection",
    });

    const root = stores.documents.add({
      id: "d-root",
      title: "Root",
      collectionId: deletedCol.id,
      deletedAt: "2026-09-01T00:00:00.000Z",
    });
    const child = stores.documents.add({
      id: "d-child",
      title: "Child",
      collectionId: deletedCol.id,
      parentDocumentId: root.id,
      deletedAt: "2026-09-01T00:00:00.000Z",
    });
    const grandchild = stores.documents.add({
      id: "d-grandchild",
      title: "Grandchild",
      collectionId: deletedCol.id,
      parentDocumentId: child.id,
      deletedAt: "2026-09-01T00:00:00.000Z",
    });
    const orphanChild = stores.documents.add({
      id: "d-orphan",
      title: "Orphan Child",
      collectionId: activeCol.id,
      parentDocumentId: "still-active-parent",
      deletedAt: "2026-09-03T00:00:00.000Z",
    });
    const detachedDraft = stores.documents.add({
      id: "d-draft",
      title: "Detached Draft",
      collectionId: null,
      deletedAt: "2026-09-04T00:00:00.000Z",
    });

    const groups = buildStructuredDocumentGroups(
      [grandchild, child, root, orphanChild, detachedDraft],
      [emptyDeletedCol, deletedCol],
      (id) => stores.collections.get(id)
    );

    expect(groups.map((g) => g.collectionId)).toEqual([
      emptyDeletedCol.id,
      deletedCol.id,
      activeCol.id,
      null,
    ]);

    const emptyGroup = groups[0];
    expect(emptyGroup.roots).toHaveLength(0);
    expect(emptyGroup.isCollectionDeleted).toBe(true);

    const deletedGroup = groups[1];
    expect(deletedGroup.totalDocuments).toBe(3);
    expect(deletedGroup.roots.map((n) => n.document.id)).toEqual([root.id]);
    expect(deletedGroup.roots[0].children.map((n) => n.document.id)).toEqual([
      child.id,
    ]);
    expect(
      deletedGroup.roots[0].children[0].children.map((n) => n.document.id)
    ).toEqual([grandchild.id]);

    const activeGroup = groups[2];
    expect(activeGroup.roots.map((n) => n.document.id)).toEqual([
      orphanChild.id,
    ]);

    const draftGroup = groups[3];
    expect(draftGroup.roots.map((n) => n.document.id)).toEqual([
      detachedDraft.id,
    ]);
  });
});
