import type { NavigationNode } from "../types";
import {
  buildMoveLocationPath,
  findDocumentIndexInStructure,
  parseMoveEventData,
} from "./documentMove";

const node = (
  id: string,
  title: string,
  children: NavigationNode[] = []
): NavigationNode => ({
  id,
  title,
  url: `/doc/${id}`,
  children,
});

describe("buildMoveLocationPath", () => {
  const structure: NavigationNode[] = [
    node("p1", "Guides", [
      node("p2", "Onboarding", [node("leaf", "Checklist")]),
      node("p3", ""),
    ]),
    node("p4", "Specs"),
  ];

  it("returns collection name for collection root", () => {
    expect(
      buildMoveLocationPath({
        collectionName: "Engineering",
        structure,
        parentDocumentId: null,
      })
    ).toBe("Engineering");
  });

  it("returns full ancestor breadcrumb path for nested parents", () => {
    expect(
      buildMoveLocationPath({
        collectionName: "Engineering",
        structure,
        parentDocumentId: "p2",
      })
    ).toBe("Engineering / Guides / Onboarding");
  });

  it("uses Untitled for unnamed ancestor nodes and falls back when parent is absent from structure", () => {
    expect(
      buildMoveLocationPath({
        collectionName: "Engineering",
        structure,
        parentDocumentId: "p3",
      })
    ).toBe("Engineering / Guides / Untitled");

    expect(
      buildMoveLocationPath({
        collectionName: "Engineering",
        structure,
        parentDocumentId: "missing",
        fallbackParentTitle: "Fallback Doc",
      })
    ).toBe("Engineering / Fallback Doc");
  });

  it("returns undefined when no collection name is provided", () => {
    expect(
      buildMoveLocationPath({
        collectionName: null,
        structure,
        parentDocumentId: "p1",
      })
    ).toBeUndefined();
  });
});

describe("findDocumentIndexInStructure", () => {
  const structure: NavigationNode[] = [
    node("a", "A", [node("a1", "A1"), node("a2", "A2")]),
    node("b", "B"),
  ];

  it("finds zero-based index at root and nested levels", () => {
    expect(findDocumentIndexInStructure(structure, "a", null)).toBe(0);
    expect(findDocumentIndexInStructure(structure, "b", null)).toBe(1);
    expect(findDocumentIndexInStructure(structure, "a2", "a")).toBe(1);
  });

  it("returns undefined when document or parent is not found", () => {
    expect(findDocumentIndexInStructure(structure, "missing", null)).toBe(
      undefined
    );
    expect(findDocumentIndexInStructure(structure, "a1", "missing")).toBe(
      undefined
    );
    expect(findDocumentIndexInStructure(null, "a", null)).toBeUndefined();
  });
});

describe("parseMoveEventData", () => {
  it("extracts valid move location fields", () => {
    expect(
      parseMoveEventData({
        collectionIds: ["c1"],
        documentIds: ["d1"],
        sourcePath: "Engineering / Guides",
        destinationPath: "Product / Specs",
        fromIndex: 2,
        toIndex: 0,
      })
    ).toEqual({
      sourcePath: "Engineering / Guides",
      destinationPath: "Product / Specs",
      fromIndex: 2,
      toIndex: 0,
    });
  });

  it("ignores missing, empty, or invalid values", () => {
    expect(parseMoveEventData(null)).toEqual({});
    expect(parseMoveEventData("bad")).toEqual({});
    expect(
      parseMoveEventData({
        sourcePath: "",
        destinationPath: 123,
        fromIndex: -1,
        toIndex: 1.5,
      })
    ).toEqual({});
  });
});
