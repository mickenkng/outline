import { type NavigationNode, NavigationNodeType } from "@shared/types";
import {
  SidebarSelectionState,
  type SelectedSidebarDocument,
} from "./SidebarSelectionContext";

const makeItem = (
  id: string,
  collectionId = "col-1"
): SelectedSidebarDocument => {
  const node: NavigationNode = {
    id,
    title: `Doc ${id.toUpperCase()}`,
    url: `/doc/${id}`,
    type: NavigationNodeType.Document,
    children: [],
  };
  return {
    id,
    title: node.title,
    collectionId,
    node,
    depth: 0,
  };
};

describe("SidebarSelectionState", () => {
  it("toggles individual items on Ctrl/Cmd+Click", () => {
    const state = new SidebarSelectionState();
    const a = makeItem("a");
    const b = makeItem("b");

    state.toggle(a);
    expect(state.isSelected("a")).toBe(true);
    expect(state.count).toBe(1);

    state.toggle(b);
    expect(state.isSelected("a")).toBe(true);
    expect(state.isSelected("b")).toBe(true);
    expect(state.count).toBe(2);

    state.toggle(a);
    expect(state.isSelected("a")).toBe(false);
    expect(state.isSelected("b")).toBe(true);
    expect(state.count).toBe(1);
  });

  it("selects a contiguous range on Shift+Click from anchor forward and backward", () => {
    const state = new SidebarSelectionState();
    const visible = ["a", "b", "c", "d", "e"].map((id) => makeItem(id));

    state.setAnchor("b", "col-1");
    state.selectRange(visible, visible[3]); // b..d
    expect(state.getSelectedItems().map((item) => item.id)).toEqual([
      "b",
      "c",
      "d",
    ]);

    // Anchor stays at b, so Shift+Clicking a selects a..b instead of b..d.
    state.selectRange(visible, visible[0]);
    expect(state.getSelectedItems().map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("supports Ctrl+Shift+Click additive ranges and fallback active anchor", () => {
    const state = new SidebarSelectionState();
    const visible = ["a", "b", "c", "d", "e"].map((id) => makeItem(id));

    // Uses active document fallback when no prior anchor was set.
    state.selectRange(visible, visible[2], { fallbackAnchorId: "a" });
    expect(state.getSelectedItems().map((item) => item.id)).toEqual([
      "a",
      "b",
      "c",
    ]);

    // Ctrl+Click e sets new anchor at e while keeping a..c.
    state.toggle(visible[4]);
    // Ctrl+Shift+Click d adds d..e without clearing a..c.
    state.selectRange(visible, visible[3], { additive: true });
    expect(
      state
        .getSelectedItems()
        .map((item) => item.id)
        .sort()
    ).toEqual(["a", "b", "c", "d", "e"]);

    state.clear();
    expect(state.count).toBe(0);
  });
});
