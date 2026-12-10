import UndoStore from "./UndoStore";
import stores from "~/stores";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("UndoStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    stores.undo.clear();
  });

  afterEach(() => {
    stores.undo.clear();
    vi.useRealTimers();
  });

  it("registers an undoable action with a 15-second default timeout", () => {
    const undoFn = vi.fn().mockResolvedValue(undefined);
    const entry = stores.undo.register({
      message: "Document moved to trash",
      undoMessage: "Document restored",
      undo: undoFn,
    });

    expect(entry.durationMs).toBe(UndoStore.DEFAULT_DURATION_MS);
    expect(UndoStore.DEFAULT_DURATION_MS).toBe(15_000);
    expect(stores.undo.current?.id).toBe(entry.id);

    vi.advanceTimersByTime(14_999);
    expect(stores.undo.current?.id).toBe(entry.id);

    vi.advanceTimersByTime(1);
    expect(stores.undo.current).toBeNull();
  });

  it("replaces an active undo action and resets the timer", () => {
    const firstUndo = vi.fn().mockResolvedValue(undefined);
    const secondUndo = vi.fn().mockResolvedValue(undefined);

    stores.undo.register({
      message: "First action",
      undo: firstUndo,
    });

    vi.advanceTimersByTime(10_000);

    const second = stores.undo.register({
      message: "Second action",
      undo: secondUndo,
    });

    vi.advanceTimersByTime(10_000);
    expect(stores.undo.current?.id).toBe(second.id);

    vi.advanceTimersByTime(5_000);
    expect(stores.undo.current).toBeNull();
  });

  it("executes undo, clears state, and prevents duplicate invocations", async () => {
    let resolveUndo!: () => void;
    const undoFn = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveUndo = resolve;
        })
    );

    stores.undo.register({
      message: "Document archived",
      undoMessage: "Document restored",
      undo: undoFn,
    });

    const firstCall = stores.undo.executeUndo();
    const secondCall = stores.undo.executeUndo();

    expect(stores.undo.isUndoing).toBe(true);
    expect(undoFn).toHaveBeenCalledTimes(1);

    resolveUndo();
    await expect(firstCall).resolves.toBe(true);
    await expect(secondCall).resolves.toBe(false);
    expect(stores.undo.current).toBeNull();
    expect(stores.undo.isUndoing).toBe(false);
  });

  it("clears state gracefully when undo fails", async () => {
    const undoFn = vi.fn().mockRejectedValue(new Error("Restore failed"));

    stores.undo.register({
      message: "Collection moved to trash",
      undo: undoFn,
    });

    await expect(stores.undo.executeUndo()).resolves.toBe(false);
    expect(stores.undo.current).toBeNull();
    expect(stores.undo.isUndoing).toBe(false);
  });

  it("dismisses an active action immediately", () => {
    stores.undo.register({
      message: "Document archived",
      undo: vi.fn().mockResolvedValue(undefined),
    });

    stores.undo.dismiss();
    expect(stores.undo.current).toBeNull();
  });
});
