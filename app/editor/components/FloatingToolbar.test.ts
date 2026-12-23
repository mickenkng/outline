import { computeFloatingToolbarHorizontalPosition } from "./FloatingToolbar";

describe("computeFloatingToolbarHorizontalPosition", () => {
  it("centers the toolbar over a centered image with zero arrow offset", () => {
    const result = computeFloatingToolbarHorizontalPosition({
      selectionLeft: 620,
      selectionRight: 820,
      align: "center",
      menuWidth: 460,
      offsetParentLeft: 0,
      offsetParentWidth: 1440,
      viewportWidth: 1440,
      contentLeft: 260,
      contentRight: 1440,
    });

    expect(result.left).toBe(490);
    expect(result.offset).toBe(0);
    expect(result.maxWidth).toBe(1156);
  });

  it("clamps a small left-aligned image toolbar clear of the left sidebar and aims the arrow at the image", () => {
    // Sidebar occupies 0..260; small 80px image sits at 280..360 (center 320).
    // Without clamping, a 480px toolbar would start at 80px (180px behind the sidebar).
    const result = computeFloatingToolbarHorizontalPosition({
      selectionLeft: 280,
      selectionRight: 360,
      align: "center",
      menuWidth: 480,
      offsetParentLeft: 0,
      offsetParentWidth: 1280,
      viewportWidth: 1280,
      contentLeft: 260,
      contentRight: 1280,
    });

    expect(result.left).toBe(272);
    expect(result.offset).toBe(192);
    // Arrow position = left + menuWidth / 2 - offset = 272 + 240 - 192 = 320 (image center).
    expect(result.left + 480 / 2 - result.offset).toBe(320);
  });

  it("clamps a small right-aligned image toolbar inside the right browser edge (or right sidebar)", () => {
    // Small 80px image sits at 1180..1260 (center 1220) in a 1280px viewport.
    const result = computeFloatingToolbarHorizontalPosition({
      selectionLeft: 1180,
      selectionRight: 1260,
      align: "center",
      menuWidth: 480,
      offsetParentLeft: 0,
      offsetParentWidth: 1280,
      viewportWidth: 1280,
      contentLeft: 260,
      contentRight: 1280,
    });

    expect(result.left).toBe(788);
    expect(result.left + 480).toBe(1268);
    expect(result.offset).toBe(-192);
    expect(result.left + 480 / 2 - result.offset).toBe(1220);

    // With a right sidebar occupying 960..1280, toolbar stays left of 960 - 12 = 948.
    const withRightSidebar = computeFloatingToolbarHorizontalPosition({
      selectionLeft: 860,
      selectionRight: 940,
      align: "center",
      menuWidth: 480,
      offsetParentLeft: 0,
      offsetParentWidth: 1280,
      viewportWidth: 1280,
      contentLeft: 260,
      contentRight: 960,
    });

    expect(withRightSidebar.left).toBe(468);
    expect(withRightSidebar.left + 480).toBe(948);
  });

  it("caps maxWidth and keeps arrow inside rounded corners on narrow viewports", () => {
    const result = computeFloatingToolbarHorizontalPosition({
      selectionLeft: 265,
      selectionRight: 285,
      align: "center",
      menuWidth: 480,
      offsetParentLeft: 0,
      offsetParentWidth: 600,
      viewportWidth: 600,
      contentLeft: 260,
      contentRight: 600,
    });

    expect(result.maxWidth).toBe(316);
    expect(result.left).toBe(272);
    // Arrow stays at least 16px inside the toolbar edges.
    const arrowRelativeX = result.maxWidth / 2 - result.offset;
    expect(arrowRelativeX).toBeGreaterThanOrEqual(16);
    expect(arrowRelativeX).toBeLessThanOrEqual(result.maxWidth - 16);
  });
});
