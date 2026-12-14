import { action, computed, makeObservable, observable } from "mobx";
import * as React from "react";
import type { NavigationNode } from "@shared/types";
import useStores from "~/hooks/useStores";

/** Minimal metadata tracked for each multi-selected document in the sidebar. */
export interface SelectedSidebarDocument {
  id: string;
  title: string;
  collectionId: string;
  node: NavigationNode;
  depth: number;
}

/**
 * Manages multi-selection of documents in the sidebar collection structure
 * using Ctrl/Cmd (toggle) and Shift (range) click modifiers.
 *
 * Uses a MobX ObservableMap so individual observer rows checking
 * `isSelected(id)` only re-render when their own selection status changes.
 */
export class SidebarSelectionState {
  public selectedItems = observable.map<string, SelectedSidebarDocument>();

  private anchorId: string | null = null;
  private anchorCollectionId: string | null = null;

  constructor() {
    makeObservable(this);
  }

  /**
   * The number of currently selected documents.
   *
   * @returns count of selected documents.
   */
  @computed
  public get count(): number {
    return this.selectedItems.size;
  }

  /**
   * Whether the given document ID is currently selected.
   *
   * @param documentId the document ID to check.
   * @returns true if selected.
   */
  public isSelected(documentId: string): boolean {
    return this.selectedItems.has(documentId);
  }

  /**
   * Returns all currently selected document entries.
   *
   * @returns array of selected documents.
   */
  public getSelectedItems(): SelectedSidebarDocument[] {
    return Array.from(this.selectedItems.values());
  }

  /**
   * Updates the selection anchor without adding to multi-selection (used on
   * normal unmodified clicks so a subsequent Shift+Click starts from here).
   *
   * @param documentId the clicked document ID.
   * @param collectionId the collection ID containing the document.
   */
  @action
  public setAnchor(documentId: string, collectionId: string): void {
    this.anchorId = documentId;
    this.anchorCollectionId = collectionId;
  }

  /**
   * Toggles a single document in the multi-selection (Ctrl/Cmd+Click).
   *
   * @param item the document entry to toggle.
   */
  @action
  public toggle(item: SelectedSidebarDocument): void {
    if (this.selectedItems.has(item.id)) {
      this.selectedItems.delete(item.id);
    } else {
      this.selectedItems.set(item.id, item);
    }
    this.anchorId = item.id;
    this.anchorCollectionId = item.collectionId;
  }

  /**
   * Selects a contiguous range of documents in visual order from the current
   * anchor (or fallback active document) to the target document (Shift+Click).
   *
   * @param visibleItems ordered list of visible documents in the current tree.
   * @param targetItem the Shift-clicked document.
   * @param options optional fallback anchor ID and additive flag (Ctrl+Shift+Click).
   */
  @action
  public selectRange(
    visibleItems: SelectedSidebarDocument[],
    targetItem: SelectedSidebarDocument,
    options?: {
      fallbackAnchorId?: string | null;
      additive?: boolean;
    }
  ): void {
    const targetIndex = visibleItems.findIndex(
      (item) => item.id === targetItem.id
    );
    if (targetIndex === -1) {
      this.selectedItems.set(targetItem.id, targetItem);
      this.anchorId = targetItem.id;
      this.anchorCollectionId = targetItem.collectionId;
      return;
    }

    let anchorIndex =
      this.anchorId &&
      (!this.anchorCollectionId ||
        this.anchorCollectionId === targetItem.collectionId)
        ? visibleItems.findIndex((item) => item.id === this.anchorId)
        : -1;

    if (anchorIndex === -1 && options?.fallbackAnchorId) {
      anchorIndex = visibleItems.findIndex(
        (item) => item.id === options.fallbackAnchorId
      );
      if (anchorIndex !== -1) {
        this.anchorId = options.fallbackAnchorId;
        this.anchorCollectionId = targetItem.collectionId;
      }
    }

    if (anchorIndex === -1) {
      anchorIndex = targetIndex;
      this.anchorId = targetItem.id;
      this.anchorCollectionId = targetItem.collectionId;
    }

    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);

    if (!options?.additive) {
      this.selectedItems.clear();
    }

    for (let i = start; i <= end; i += 1) {
      const item = visibleItems[i];
      this.selectedItems.set(item.id, item);
    }
  }

  /**
   * Clears all selected documents.
   */
  @action
  public clear(): void {
    if (this.selectedItems.size > 0) {
      this.selectedItems.clear();
    }
  }
}

const SidebarSelectionContext = React.createContext<SidebarSelectionState>(
  new SidebarSelectionState()
);

/**
 * Provides shared sidebar document multi-selection state and clears selection
 * when the user presses Escape outside of inputs or dialogs.
 *
 * @param props React children to wrap.
 * @returns the context provider wrapping children.
 */
export function SidebarSelectionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { dialogs } = useStores();
  const [selection] = React.useState(() => new SidebarSelectionState());

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (selection.count === 0 || dialogs.modalStack.size > 0) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.closest('[contenteditable="true"]'))
      ) {
        return;
      }
      selection.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialogs, selection]);

  return (
    <SidebarSelectionContext.Provider value={selection}>
      {children}
    </SidebarSelectionContext.Provider>
  );
}

/**
 * Returns the nearest SidebarSelectionState instance.
 *
 * @returns the sidebar selection state.
 */
export function useSidebarSelection(): SidebarSelectionState {
  return React.useContext(SidebarSelectionContext);
}
