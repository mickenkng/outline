import { action, makeObservable, observable, runInAction } from "mobx";
import { toast } from "sonner";
import { errToString } from "@shared/utils/error";
import type RootStore from "./RootStore";

export interface UndoableAction {
  id: string;
  /** Human-readable description of the action that can be undone. */
  message: string;
  /** Optional success message shown after reverting the action. */
  undoMessage?: string;
  /** Callback that reverts the action on the server and in local stores. */
  undo: () => Promise<void>;
  /** Epoch timestamp (ms) when the action was registered. */
  createdAt: number;
  /** Epoch timestamp (ms) when the undo window expires. */
  expiresAt: number;
  /** Total duration (ms) of the undo window. */
  durationMs: number;
}

export interface RegisterUndoParams {
  message: string;
  undoMessage?: string;
  undo: () => Promise<void>;
  durationMs?: number;
}

/**
 * Manages the most recent undoable archive or delete action, exposing a
 * timed window during which the user can revert it via button or Ctrl+Z.
 */
export default class UndoStore {
  /** Default undo window duration in milliseconds (15 seconds). */
  public static readonly DEFAULT_DURATION_MS = 15_000;

  @observable
  public current: UndoableAction | null = null;

  @observable
  public isUndoing = false;

  public rootStore: RootStore;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private counter = 0;

  constructor(rootStore: RootStore) {
    this.rootStore = rootStore;
    makeObservable(this);
  }

  /**
   * Registers a new undoable action and starts its expiration timer. Any
   * previously active undoable action is replaced.
   *
   * @param params the action message, revert callback, and optional duration.
   * @returns the registered undoable action.
   */
  @action
  public register(params: RegisterUndoParams): UndoableAction {
    this.clearTimer();

    const now = Date.now();
    const durationMs = params.durationMs ?? UndoStore.DEFAULT_DURATION_MS;
    const entry: UndoableAction = {
      id: `undo-${++this.counter}`,
      message: params.message,
      undoMessage: params.undoMessage,
      undo: params.undo,
      createdAt: now,
      expiresAt: now + durationMs,
      durationMs,
    };

    this.current = entry;
    this.isUndoing = false;

    this.timer = setTimeout(() => {
      runInAction(() => {
        if (this.current?.id === entry.id && !this.isUndoing) {
          this.current = null;
          this.timer = null;
        }
      });
    }, durationMs);

    return entry;
  }

  /**
   * Reverts the currently active undoable action, if any.
   *
   * @returns true if an undo action was executed and succeeded, false otherwise.
   */
  @action
  public executeUndo = async (): Promise<boolean> => {
    const entry = this.current;
    if (!entry || this.isUndoing) {
      return false;
    }

    this.clearTimer();
    this.isUndoing = true;

    try {
      await entry.undo();
      runInAction(() => {
        if (this.current?.id === entry.id) {
          this.current = null;
        }
        this.isUndoing = false;
      });
      if (entry.undoMessage) {
        toast.success(entry.undoMessage);
      }
      return true;
    } catch (err) {
      runInAction(() => {
        if (this.current?.id === entry.id) {
          this.current = null;
        }
        this.isUndoing = false;
      });
      toast.error(errToString(err));
      return false;
    }
  };

  /**
   * Dismisses the current undo popup without reverting the action.
   */
  @action
  public dismiss = (): void => {
    this.clearTimer();
    this.current = null;
    this.isUndoing = false;
  };

  /**
   * Clears all state and timers, invoked when the root store resets.
   */
  @action
  public clear = (): void => {
    this.dismiss();
  };

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
