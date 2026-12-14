import * as React from "react";
import { useDragLayer } from "~/components/DragAndDrop";

const DraggedItemContext = React.createContext<string | undefined>(undefined);
const EMPTY_DRAGGED_IDS: ReadonlySet<string> = new Set();
const DraggedItemIdsContext =
  React.createContext<ReadonlySet<string>>(EMPTY_DRAGGED_IDS);

const SidebarScrollContext = React.createContext<HTMLElement | null>(null);

/**
 * Provides the sidebar's scroll container so descendants can virtualize their
 * content against it.
 */
export const SidebarScrollProvider = SidebarScrollContext.Provider;

/**
 * Returns the sidebar scroll container element, or null if not within a
 * SidebarScrollProvider.
 */
export function useSidebarScrollElement(): HTMLElement | null {
  return React.useContext(SidebarScrollContext);
}

/**
 * Subscribes once to the drag state and exposes the id(s) of the dragged item(s)
 * via context.
 *
 * Virtualized sidebar trees read this to keep dragged rows mounted for the
 * duration of a drag, so that rows keep their dragging state.
 */
export function DragActiveProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isDragging, itemId, selectedIds } = useDragLayer((monitor) => {
    const item = monitor.getItem();
    return {
      isDragging: monitor.isDragging(),
      itemId: item?.id,
      selectedIds: item?.selectedIds,
    };
  });

  const draggedIds = React.useMemo<ReadonlySet<string>>(() => {
    if (!isDragging || !itemId) {
      return EMPTY_DRAGGED_IDS;
    }
    if (selectedIds && selectedIds.length > 0) {
      return new Set(selectedIds);
    }
    return new Set([itemId]);
  }, [isDragging, itemId, selectedIds]);

  // Expose drag state to CSS so per-row UI (e.g. the hover actions slot) can
  // be hidden for the duration of a drag without re-rendering
  React.useEffect(() => {
    document.body.toggleAttribute("data-drag-active", isDragging);
    return () => document.body.removeAttribute("data-drag-active");
  }, [isDragging]);

  return (
    <DraggedItemContext.Provider value={itemId}>
      <DraggedItemIdsContext.Provider value={draggedIds}>
        {children}
      </DraggedItemIdsContext.Provider>
    </DraggedItemContext.Provider>
  );
}

/**
 * Returns the id of the item being dragged, or undefined when no drag is in
 * progress.
 */
export function useDraggedItemId(): string | undefined {
  return React.useContext(DraggedItemContext);
}

/**
 * Returns the set of all item IDs currently being dragged (including all items
 * in a multi-selection drag).
 *
 * @returns set of currently dragged item IDs.
 */
export function useDraggedItemIds(): ReadonlySet<string> {
  return React.useContext(DraggedItemIdsContext);
}
