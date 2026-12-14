import { type NavigationNode, NavigationNodeType } from "@shared/types";
import {
  buildMovePlan,
  countDescendantDocuments,
  describeDestinationLocation,
  describeSourceLocation,
  findNodeLocationInTree,
  isNoOpMove,
  normalizeMovedItems,
  type DocumentMoveStep,
} from "./documentMove";

const makeNode = (
  id: string,
  title: string,
  children: NavigationNode[] = []
): NavigationNode => ({
  id,
  title,
  url: `/doc/${id}`,
  type: NavigationNodeType.Document,
  children,
});

/**
 * Replays a sequence of server `documentMover` splice operations on a cloned
 * collection map so tests can verify the exact resulting tree after forward
 * and undo plans.
 */
function replayServerMoves(
  initial: Record<string, NavigationNode[]>,
  steps: DocumentMoveStep[]
): Record<string, NavigationNode[]> {
  const clone = (nodes: NavigationNode[]): NavigationNode[] =>
    nodes.map((n) => ({ ...n, children: clone(n.children) }));

  const state: Record<string, NavigationNode[]> = {};
  for (const [cid, nodes] of Object.entries(initial)) {
    state[cid] = clone(nodes);
  }

  for (const step of steps) {
    let removed: NavigationNode | undefined;
    let fromCid = "";
    let fromParent: string | null = null;
    let fromIndex = 0;

    for (const [cid, roots] of Object.entries(state)) {
      const loc = findNodeLocationInTree(roots, cid, step.documentId);
      if (loc) {
        fromCid = cid;
        fromParent = loc.parentDocumentId;
        fromIndex = loc.index;
        const sourceList = loc.parentDocumentId
          ? findNodeLocationInTree(roots, cid, loc.parentDocumentId)!.node
              .children
          : roots;
        [removed] = sourceList.splice(loc.index, 1);
        break;
      }
    }

    if (!removed) {
      throw new Error(`Node ${step.documentId} not found`);
    }

    const destRoots = state[step.collectionId] ?? [];
    state[step.collectionId] = destRoots;
    const destList = step.parentDocumentId
      ? findNodeLocationInTree(
          destRoots,
          step.collectionId,
          step.parentDocumentId
        )!.node.children
      : destRoots;

    const sameParent =
      fromCid === step.collectionId && fromParent === step.parentDocumentId;
    const toIndex =
      step.index !== undefined
        ? sameParent && fromIndex < step.index
          ? step.index - 1
          : step.index
        : destList.length;

    destList.splice(toIndex, 0, removed);
  }

  return state;
}

describe("documentMove helpers", () => {
  const sampleTree = (): NavigationNode[] => [
    makeNode("a", "Doc A"),
    makeNode("b", "Doc B", [
      makeNode("b1", "Doc B1"),
      makeNode("b2", "Doc B2", [makeNode("b2a", "Doc B2a")]),
    ]),
    makeNode("c", "Doc C"),
    makeNode("d", "Doc D"),
    makeNode("e", "Doc E"),
  ];

  it("finds nested node locations with parent, index, and ancestors", () => {
    const loc = findNodeLocationInTree(sampleTree(), "col-1", "b2a");
    expect(loc).not.toBeNull();
    expect(loc?.parentDocumentId).toBe("b2");
    expect(loc?.index).toBe(0);
    expect(loc?.ancestorIds).toEqual(["b", "b2"]);
    expect(loc?.ancestorTitles).toEqual(["Doc B", "Doc B2"]);
  });

  it("counts nested descendant documents recursively", () => {
    const bNode = sampleTree()[1];
    expect(countDescendantDocuments(bNode)).toBe(3);
    expect(countDescendantDocuments(sampleTree()[0])).toBe(0);
  });

  it("prunes selected descendants and preserves tree order", () => {
    const trees = new Map([["col-1", sampleTree()]]);
    const normalized = normalizeMovedItems(
      [
        { id: "d", title: "Doc D", collectionId: "col-1" },
        { id: "b2a", title: "Doc B2a", collectionId: "col-1" },
        { id: "b", title: "Doc B", collectionId: "col-1" },
        { id: "b1", title: "Doc B1", collectionId: "col-1" },
        { id: "a", title: "Doc A", collectionId: "col-1" },
      ],
      trees
    );

    expect(normalized.map((item) => item.id)).toEqual(["a", "b", "d"]);
  });

  it("detects single-document no-op moves accurately", () => {
    const trees = new Map([["col-1", sampleTree()]]);
    const docC = [{ id: "c", title: "Doc C", collectionId: "col-1" }];

    // Doc C is at index 2; dropping at index 2 or 3 in same parent is a no-op.
    expect(
      isNoOpMove(
        docC,
        { collectionId: "col-1", parentDocumentId: null, index: 2 },
        trees
      )
    ).toBe(true);
    expect(
      isNoOpMove(
        docC,
        { collectionId: "col-1", parentDocumentId: null, index: 3 },
        trees
      )
    ).toBe(true);

    // Moving to a different index or parent is not a no-op.
    expect(
      isNoOpMove(
        docC,
        { collectionId: "col-1", parentDocumentId: null, index: 0 },
        trees
      )
    ).toBe(false);
    expect(
      isNoOpMove(
        docC,
        { collectionId: "col-1", parentDocumentId: "b", index: 0 },
        trees
      )
    ).toBe(false);
  });

  it("plans and exactly undoes moving multiple docs down within the same parent", () => {
    const initial = { "col-1": sampleTree() };
    const trees = new Map(Object.entries(initial));
    const items = [
      { id: "a", title: "Doc A", collectionId: "col-1" },
      { id: "c", title: "Doc C", collectionId: "col-1" },
    ];

    const plan = buildMovePlan(
      items,
      { collectionId: "col-1", parentDocumentId: null, index: 5 },
      trees
    );

    const afterForward = replayServerMoves(
      initial,
      plan.map((p) => p.forward)
    );
    expect(afterForward["col-1"].map((n) => n.id)).toEqual([
      "b",
      "d",
      "e",
      "a",
      "c",
    ]);

    const afterUndo = replayServerMoves(
      afterForward,
      [...plan].reverse().map((p) => p.undo)
    );
    expect(afterUndo["col-1"].map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  it("plans and exactly undoes moving multiple docs up to the start of the same parent", () => {
    const initial = { "col-1": sampleTree() };
    const trees = new Map(Object.entries(initial));
    const items = [
      { id: "c", title: "Doc C", collectionId: "col-1" },
      { id: "e", title: "Doc E", collectionId: "col-1" },
    ];

    const plan = buildMovePlan(
      items,
      { collectionId: "col-1", parentDocumentId: null, index: 0 },
      trees
    );

    const afterForward = replayServerMoves(
      initial,
      plan.map((p) => p.forward)
    );
    expect(afterForward["col-1"].map((n) => n.id)).toEqual([
      "c",
      "e",
      "a",
      "b",
      "d",
    ]);

    const afterUndo = replayServerMoves(
      afterForward,
      [...plan].reverse().map((p) => p.undo)
    );
    expect(afterUndo["col-1"].map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  it("plans and exactly undoes moving multiple docs across collections and into nested parents", () => {
    const initial = {
      "col-1": sampleTree(),
      "col-2": [makeNode("x", "Doc X"), makeNode("y", "Doc Y")],
    };
    const trees = new Map(Object.entries(initial));
    const items = [
      { id: "a", title: "Doc A", collectionId: "col-1" },
      { id: "b1", title: "Doc B1", collectionId: "col-1" },
      { id: "d", title: "Doc D", collectionId: "col-1" },
    ];

    const plan = buildMovePlan(
      items,
      { collectionId: "col-2", parentDocumentId: "x", index: 0 },
      trees
    );

    const afterForward = replayServerMoves(
      initial,
      plan.map((p) => p.forward)
    );
    expect(afterForward["col-1"].map((n) => n.id)).toEqual(["b", "c", "e"]);
    expect(afterForward["col-1"][0].children.map((n) => n.id)).toEqual(["b2"]);
    expect(afterForward["col-2"][0].children.map((n) => n.id)).toEqual([
      "a",
      "b1",
      "d",
    ]);

    const afterUndo = replayServerMoves(
      afterForward,
      [...plan].reverse().map((p) => p.undo)
    );
    expect(afterUndo["col-1"].map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(afterUndo["col-1"][1].children.map((n) => n.id)).toEqual([
      "b1",
      "b2",
    ]);
    expect(afterUndo["col-2"][0].children).toEqual([]);
  });

  it("formats clear From and To location paths including relative position", () => {
    const nodes = sampleTree();

    expect(
      describeSourceLocation(
        { id: "b2a", title: "Doc B2a", collectionId: "col-1" },
        "Engineering",
        nodes
      )
    ).toBe("Engineering / Doc B / Doc B2");

    expect(
      describeDestinationLocation(
        { collectionId: "col-1", parentDocumentId: null, index: 0 },
        "Engineering",
        nodes,
        {
          topLabel: "top",
          afterLabel: (title) => `after "${title}"`,
        }
      )
    ).toBe("Engineering (top)");

    expect(
      describeDestinationLocation(
        { collectionId: "col-1", parentDocumentId: "b", index: 1 },
        "Engineering",
        nodes,
        {
          topLabel: "top",
          afterLabel: (title) => `after "${title}"`,
        }
      )
    ).toBe('Engineering / Doc B (after "Doc B1")');

    expect(
      describeDestinationLocation(
        { collectionId: "col-1", parentDocumentId: "b2" },
        "Engineering",
        nodes,
        {
          topLabel: "top",
          afterLabel: (title) => `after "${title}"`,
        }
      )
    ).toBe("Engineering / Doc B / Doc B2");
  });
});
