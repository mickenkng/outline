import fractionalIndex from "fractional-index";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PersonalCollectionId } from "@shared/constants";
import { errToString } from "@shared/utils/error";
import Icon from "@shared/components/Icon";
import {
  type NavigationNode,
  type SidebarSection,
  UserPreference,
} from "@shared/types";
import type Collection from "~/models/Collection";
import type Document from "~/models/Document";
import type GroupMembership from "~/models/GroupMembership";
import type Star from "~/models/Star";
import UserMembership from "~/models/UserMembership";
import ConfirmMoveDialog from "~/components/ConfirmMoveDialog";
import { useDragRef, useDropRef } from "~/components/DragAndDrop";
import useCurrentUser from "~/hooks/useCurrentUser";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type CollectionsStore from "~/stores/CollectionsStore";
import { useSidebarSelection } from "../components/SidebarSelectionContext";
import {
  isNoOpMove,
  normalizeMovedItems,
  type MovableDocumentItem,
} from "../lib/documentMove";
import { useSidebarLabelAndIcon } from "./useSidebarLabelAndIcon";

export type DragObject = NavigationNode & {
  depth: number;
  collectionId: string;
  badgeCount?: number;
  selectedIds?: string[];
  selectedItems?: MovableDocumentItem[];
};

function buildCollectionTrees(
  collections: CollectionsStore,
  collectionIds: Iterable<string>
): Map<string, NavigationNode[]> {
  const trees = new Map<string, NavigationNode[]>();
  for (const cid of collectionIds) {
    if (!cid || trees.has(cid)) {
      continue;
    }
    const col = collections.get(cid);
    if (col?.documents) {
      trees.set(cid, col.documents);
    }
  }
  return trees;
}

function getDraggedItems(
  item: DragObject,
  collections: CollectionsStore
): MovableDocumentItem[] {
  const raw: MovableDocumentItem[] =
    item.selectedItems && item.selectedItems.length > 0
      ? item.selectedItems
      : [
          {
            id: item.id,
            title: item.title,
            collectionId: item.collectionId,
            node: item,
          },
        ];

  const trees = buildCollectionTrees(
    collections,
    raw.map((entry) => entry.collectionId)
  );
  return normalizeMovedItems(raw, trees);
}

function hasPermissionChange(
  items: MovableDocumentItem[],
  targetCollection: Collection | undefined,
  collections: CollectionsStore,
  isDraftCheck: (id: string) => boolean
): boolean {
  if (!targetCollection) {
    return false;
  }

  return items.some((entry) => {
    const prevCollection = collections.get(entry.collectionId);
    return (
      !!prevCollection &&
      prevCollection.id !== targetCollection.id &&
      prevCollection.permission !== targetCollection.permission &&
      !isDraftCheck(entry.id)
    );
  });
}

/**
 * Returns functions to start and cancel a timer that calls the callback once
 * an item has been held over a target for half a second.
 *
 * @param callback The function to call.
 * @returns a tuple of the start and cancel functions.
 */
function useHoverTimer(callback: () => void) {
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const callbackRef = React.useRef(callback);

  React.useEffect(() => {
    callbackRef.current = callback;
  });

  const start = React.useCallback(() => {
    if (!timeoutRef.current) {
      timeoutRef.current = setTimeout(() => {
        timeoutRef.current = undefined;
        callbackRef.current();
      }, 500);
    }
  }, []);

  const cancel = React.useCallback(() => {
    clearTimeout(timeoutRef.current);
    timeoutRef.current = undefined;
  }, []);

  React.useEffect(() => cancel, [cancel]);

  return [start, cancel] as const;
}

/**
 * Hook for shared logic that allows dragging a Starred item
 *
 * @param star The related Star model.
 */
export function useDragStar(
  star: Star
): [{ isDragging: boolean }, React.RefCallback<HTMLElement>] {
  const id = star.id;
  const { label: title, icon } = useSidebarLabelAndIcon(star);

  const [isDragging, dragRef] = useDragRef({
    type: "star",
    item: () => ({ id, title, icon }),
  });

  return [{ isDragging }, dragRef];
}

/**
 * Hook for shared logic that allows dropping documents and collections to create a star
 *
 * @param getIndex A function to get the index of the current item where the star should be inserted.
 */
export function useDropToCreateStar(getIndex?: () => string) {
  const accept = [
    "document",
    "collection",
    "userMembership",
    "groupMembership",
  ];
  const { documents, stars, collections, userMemberships, groupMemberships } =
    useStores();

  return useDropRef<DragObject, { isOverCursor: boolean; isDragging: boolean }>(
    {
      accept,
      drop: async (item, monitor) => {
        // A more specific drop target (e.g. a reorder cursor) has already
        // handled this drop, so avoid creating a duplicate star.
        if (monitor.didDrop()) {
          return;
        }

        const type = monitor.getItemType();
        let model;

        if (type === "collection") {
          model = collections.get(item.id);
        } else if (type === "userMembership") {
          model = userMemberships.get(item.id)?.document;
        } else if (type === "groupMembership") {
          model = groupMemberships.get(item.id)?.document;
        } else {
          model = documents.get(item.id);
        }
        await model?.star(
          getIndex?.() ?? fractionalIndex(null, stars.orderedData[0].index)
        );
      },
      collect: (monitor) => ({
        isOverCursor: !!monitor.isOver({ shallow: true }),
        isDragging: accept.includes(String(monitor.getItemType())),
      }),
    }
  );
}

/**
 * Hook for shared logic that allows dropping stars to reorder
 *
 * @param getIndex A function to get the index of the current item where the star should be inserted.
 */
export function useDropToReorderStar(getIndex?: () => string) {
  const { stars } = useStores();

  return useDropRef<DragObject, { isOverCursor: boolean; isDragging: boolean }>(
    {
      accept: "star",
      drop: async (item) => {
        const star = stars.get(item.id);
        void star?.save({
          index:
            getIndex?.() ?? fractionalIndex(null, stars.orderedData[0].index),
        });
      },
      collect: (monitor) => ({
        isOverCursor: !!monitor.isOver(),
        isDragging: monitor.getItemType() === "star",
      }),
    }
  );
}

/**
 * Hook for shared logic that allows dragging a sidebar section by its header.
 *
 * @param section The section to drag.
 * @param title The localized title of the section, shown in the drag preview.
 */
export function useDragSidebarSection(
  section: SidebarSection,
  title: string
): [{ isDragging: boolean }, React.RefCallback<HTMLElement>] {
  const [isDragging, dragRef] = useDragRef({
    type: "sidebarSection",
    item: () => ({ id: section, title }),
  });

  return [{ isDragging }, dragRef];
}

/**
 * Hook for shared logic that allows dropping a sidebar section to reorder it,
 * persisting the new order as a user preference.
 *
 * @param getNewOrder A function that returns the section order after dropping the given section here, or undefined when the drop would not change the order.
 */
export function useDropToReorderSidebarSection(
  getNewOrder: (section: SidebarSection) => SidebarSection[] | undefined
) {
  const user = useCurrentUser();

  return useDropRef<
    { id: SidebarSection; title: string },
    { isOverCursor: boolean; isDragging: boolean }
  >({
    accept: "sidebarSection",
    drop: (item) => {
      const order = getNewOrder(item.id);
      if (order) {
        void user.savePreference(UserPreference.SidebarSectionOrder, order);
      }
    },
    canDrop: (item) => !!getNewOrder(item.id),
    collect: (monitor) => ({
      isOverCursor: monitor.isOver() && monitor.canDrop(),
      isDragging: monitor.getItemType() === "sidebarSection",
    }),
  });
}

/**
 * Hook for shared logic that allows dragging documents.
 *
 * @param node The NavigationNode model to drag.
 * @param depth The depth of the node in the sidebar.
 * @param document The related Document model.
 * @param isEditing Whether the sidebar item is currently being edited.
 */
export function useDragDocument(
  node: NavigationNode,
  depth: number,
  document?: Document,
  isEditing?: boolean
) {
  const { collections } = useStores();
  const selection = useSidebarSelection();
  const icon = document?.icon || node.icon || node.emoji;
  const color = document?.color || node.color;
  const initial = document?.initial || node.title;

  const [isDragging, dragRef] = useDragRef<DragObject>({
    type: "document",
    item: () => {
      let selectedItems: MovableDocumentItem[] | undefined;
      let selectedIds: string[] | undefined;
      let badgeCount: number | undefined;
      let dragTitle = node.title;

      if (selection.isSelected(node.id) && selection.count > 1) {
        const rawSelected: MovableDocumentItem[] = selection
          .getSelectedItems()
          .map((entry) => ({
            id: entry.id,
            title: entry.title,
            collectionId: entry.collectionId,
            node: entry.node,
          }));
        const trees = buildCollectionTrees(
          collections,
          rawSelected.map((entry) => entry.collectionId)
        );
        const normalized = normalizeMovedItems(rawSelected, trees);
        if (
          normalized.length > 1 ||
          (normalized.length === 1 && normalized[0].id !== node.id)
        ) {
          selectedItems = normalized;
          selectedIds = normalized.map((entry) => entry.id);
          badgeCount = normalized.length > 1 ? normalized.length : undefined;
          dragTitle = normalized[0].title;
        }
      }

      return {
        ...node,
        title: dragTitle,
        depth,
        icon: icon ? (
          <Icon initial={initial} value={icon} color={color} />
        ) : undefined,
        collectionId: document?.collectionId || node.collectionId || "",
        selectedItems,
        selectedIds,
        badgeCount,
      } as DragObject;
    },
    canDrag: () => !!document?.isActive && !isEditing,
  });

  return [{ isDragging }, dragRef] as const;
}

/**
 * Hook for shared logic that allows dropping documents on a collection to move
 * them to the top of it.
 *
 * @param collection The collection to move documents to, or undefined for the
 * personal collection when it does not exist yet.
 * @param expandNode A function to expand the collection.
 */
export function useDropToChangeCollection(
  collection: Collection | undefined,
  expandNode: () => void
) {
  const { t } = useTranslation();
  const { auth, documents, collections, dialogs, policies } = useStores();
  const selection = useSidebarSelection();
  const can = usePolicy(collection);
  const [startHover, cancelHover] = useHoverTimer(expandNode);
  const target = collection ?? {
    id: PersonalCollectionId,
    displayName: t("Personal"),
    permission: undefined,
  };

  const result = useDropRef<DragObject, { isOver: boolean; canDrop: boolean }>({
    accept: "document",
    drop: async (item, monitor) => {
      // Nested targets handle drops over them, even when they reject the item.
      if (monitor.didDrop() || !monitor.isOver({ shallow: true })) {
        return;
      }

      const movedItems = getDraggedItems(item, collections);
      if (movedItems.length === 0) {
        return;
      }

      const trees = buildCollectionTrees(collections, [
        target.id,
        ...movedItems.map((entry) => entry.collectionId),
      ]);

      if (
        isNoOpMove(
          movedItems,
          { collectionId: target.id, parentDocumentId: null, index: 0 },
          trees
        )
      ) {
        return;
      }

      const permChange = hasPermissionChange(
        movedItems,
        collection,
        collections,
        (id) => !!documents.get(id)?.isDraft
      );

      const modalTitle = permChange
        ? t("Move and change permissions?")
        : movedItems.length > 1
          ? t("Move {{ count }} documents", { count: movedItems.length })
          : t("Move document");

      dialogs.openModal({
        title: modalTitle,
        content: (
          <ConfirmMoveDialog
            items={movedItems}
            collection={target}
            collectionId={target.id}
            parentDocumentId={null}
            index={0}
            onSuccess={() => {
              expandNode();
              selection.clear();
            }}
          />
        ),
      });
    },
    canDrop: (item) => {
      const canCreateInTarget = collection
        ? can.createDocument
        : !!auth.team &&
          policies.abilities(auth.team.id).createPersonalCollection;
      if (!canCreateInTarget) {
        return false;
      }
      const draggedIds = item.selectedIds?.length
        ? item.selectedIds
        : [item.id];
      return draggedIds.every((id) => !!policies.abilities(id).move);
    },
    hover: (_, monitor) => {
      if (
        collection?.hasDocuments &&
        monitor.canDrop() &&
        monitor.isOver({ shallow: true })
      ) {
        startHover();
      }
    },
    collect: (monitor) => ({
      isOver: monitor.isOver({ shallow: true }),
      canDrop: monitor.canDrop(),
    }),
  });

  const isOver = result[0].isOver;
  React.useEffect(() => {
    if (!isOver) {
      cancelHover();
    }
  }, [isOver, cancelHover]);

  return result;
}

/**
 * Hook for shared logic that allows dropping documents to reparent
 *
 * @param node The NavigationNode model to drop.
 * @param collection The collection that contains the node, if known.
 * @param setExpanded A function to expand the parent node.
 */
export function useDropToReparentDocument(
  node: NavigationNode | undefined,
  collection: Collection | undefined,
  setExpanded: () => void
) {
  const { t } = useTranslation();
  const { documents, collections, dialogs, policies } = useStores();
  const selection = useSidebarSelection();
  const hasChildDocuments = !!node?.children.length;
  const document = node ? documents.get(node.id) : undefined;

  const [startHover, cancelHover] = useHoverTimer(setExpanded);

  const result = useDropRef<DragObject, { isOverReparent: boolean }>({
    accept: "document",
    drop: async (item, monitor) => {
      if (monitor.didDrop() || !node) {
        return;
      }

      const targetCollectionId =
        collection?.id ??
        node.collectionId ??
        documents.get(node.id)?.collectionId;
      if (!targetCollectionId) {
        return;
      }

      const targetCollection =
        collection ?? collections.get(targetCollectionId);
      const movedItems = getDraggedItems(item, collections);
      if (movedItems.length === 0) {
        return;
      }

      const trees = buildCollectionTrees(collections, [
        targetCollectionId,
        ...movedItems.map((entry) => entry.collectionId),
      ]);

      if (
        isNoOpMove(
          movedItems,
          { collectionId: targetCollectionId, parentDocumentId: node.id },
          trees
        )
      ) {
        return;
      }

      const permChange = hasPermissionChange(
        movedItems,
        targetCollection,
        collections,
        (id) => !!documents.get(id)?.isDraft
      );

      const modalTitle = permChange
        ? t("Move and change permissions?")
        : movedItems.length > 1
          ? t("Move {{ count }} documents", { count: movedItems.length })
          : t("Move document");

      dialogs.openModal({
        title: modalTitle,
        content: (
          <ConfirmMoveDialog
            items={movedItems}
            collection={targetCollection}
            collectionId={targetCollectionId}
            parentDocumentId={node.id}
            onSuccess={() => {
              setExpanded();
              selection.clear();
            }}
          />
        ),
      });
    },
    canDrop: (item) => {
      if (!node) {
        return false;
      }

      const draggedIds = item.selectedIds?.length
        ? item.selectedIds
        : [item.id];
      if (
        draggedIds.includes(node.id) ||
        !draggedIds.every((id) => !!policies.abilities(id).move)
      ) {
        return false;
      }

      if (!document) {
        return true; // optimistic, in case the document is not loaded yet; server will check for permissions before performing the move.
      }

      return (
        document.isActive &&
        !document.pathTo.some((ancestor) => draggedIds.includes(ancestor.id))
      );
    },
    hover: (_item, monitor) => {
      // Enables expansion of document children when hovering over the document
      // for more than half a second.
      if (
        hasChildDocuments &&
        monitor.canDrop() &&
        monitor.isOver({
          shallow: true,
        })
      ) {
        startHover();
      }
    },
    // Collected values must stay unchanged while the target is not hovered.
    // Collecting global drag state (e.g. a bare canDrop) re-renders every
    // sidebar row at drag start and drop.
    collect: (monitor) => ({
      isOverReparent: monitor.isOver({ shallow: true }) && monitor.canDrop(),
    }),
  });

  const isOverReparent = result[0].isOverReparent;
  React.useEffect(() => {
    if (!isOverReparent) {
      cancelHover();
    }
  }, [isOverReparent, cancelHover]);

  return result;
}

/**
 * Hook for shared logic that allows dropping documents to reorder
 *
 * @param node The NavigationNode model to drop.
 * @param collection The related Collection model, if published
 * @param getMoveParams A function to get the move parameters for the document.
 */
export function useDropToReorderDocument(
  node: NavigationNode,
  collection: Collection | undefined,
  getMoveParams: (item: DragObject) =>
    | undefined
    | {
        documentId: string;
        collectionId: string;
        parentDocumentId: string | undefined;
        index: number;
      }
) {
  const { t } = useTranslation();
  const { documents, collections, dialogs, policies } = useStores();
  const selection = useSidebarSelection();

  const document = documents.get(node.id);

  return useDropRef<DragObject, { isOverReorder: boolean }>({
    accept: "document",
    canDrop: (item: DragObject) => {
      const draggedIds = item.selectedIds?.length
        ? item.selectedIds
        : [item.id];
      if (
        (document && !document.isActive) ||
        !draggedIds.every((id) => !!policies.abilities(id).move)
      ) {
        return false;
      }

      const params = getMoveParams(item);
      if (!params) {
        return false;
      }

      if (params.parentDocumentId) {
        if (draggedIds.includes(params.parentDocumentId)) {
          return false;
        }
        const targetParent = documents.get(params.parentDocumentId);
        if (
          targetParent?.pathTo.some((ancestor) =>
            draggedIds.includes(ancestor.id)
          )
        ) {
          return false;
        }
      }

      if (draggedIds.length === 1 && item.id === node.id) {
        // A document can only be dropped on its own cursor when that moves it to
        // a different parent, e.g. out of the end of an expanded subtree.
        return (
          params.parentDocumentId !== item.id &&
          (params.parentDocumentId ?? null) !==
            (document?.parentDocumentId ?? null)
        );
      }

      return true;
    },
    drop: async (item) => {
      const movedItems = getDraggedItems(item, collections);
      if (movedItems.length === 0) {
        return;
      }

      if (
        !collection?.isManualSort &&
        movedItems.every((entry) => entry.collectionId === collection?.id)
      ) {
        toast.message(
          t(
            "You can’t reorder documents in an alphabetically sorted collection"
          )
        );
        return;
      }

      const params = getMoveParams(item);
      if (!params) {
        return;
      }

      const trees = buildCollectionTrees(collections, [
        params.collectionId,
        ...movedItems.map((entry) => entry.collectionId),
      ]);

      if (
        isNoOpMove(
          movedItems,
          {
            collectionId: params.collectionId,
            parentDocumentId: params.parentDocumentId ?? null,
            index: params.index,
          },
          trees
        )
      ) {
        return;
      }

      const targetCollection =
        collection ?? collections.get(params.collectionId);
      const permChange = hasPermissionChange(
        movedItems,
        targetCollection,
        collections,
        (id) => !!documents.get(id)?.isDraft
      );

      const modalTitle = permChange
        ? t("Move and change permissions?")
        : movedItems.length > 1
          ? t("Move {{ count }} documents", { count: movedItems.length })
          : t("Move document");

      dialogs.openModal({
        title: modalTitle,
        content: (
          <ConfirmMoveDialog
            items={movedItems}
            collection={targetCollection}
            collectionId={params.collectionId}
            parentDocumentId={params.parentDocumentId ?? null}
            index={params.index}
            onSuccess={() => {
              selection.clear();
            }}
          />
        ),
      });
    },
    // Collected values must stay unchanged while the target is not hovered.
    // Collecting global drag state (e.g. a bare canDrop) re-renders every
    // sidebar row at drag start and drop.
    collect: (monitor) => ({
      isOverReorder: monitor.isOver() && monitor.canDrop(),
    }),
  });
}

/**
 * Hook for shared logic that allows dragging user memberships.
 *
 * @param membership The UserMembership or GroupMembership model to drag.
 */
export function useDragMembership(
  membership: UserMembership | GroupMembership
) {
  const id = membership.id;
  const { label: title, icon } = useSidebarLabelAndIcon(membership);

  const [isDragging, dragRef] = useDragRef({
    type:
      membership instanceof UserMembership
        ? "userMembership"
        : "groupMembership",
    item: () => ({ id, title, icon }),
  });

  return [{ isDragging }, dragRef] as const;
}

/**
 * Hook for shared logic that allows dropping user memberships to reorder
 *
 * @param getIndex A function to get the index of the current item where the membership should be inserted.
 */
export function useDropToReorderUserMembership(getIndex?: () => string) {
  const { userMemberships } = useStores();
  const user = useCurrentUser();

  return useDropRef<DragObject, { isOverCursor: boolean; isDragging: boolean }>(
    {
      accept: "userMembership",
      drop: async (item) => {
        const userMembership = userMemberships.get(item.id);
        void userMembership?.save({
          index:
            getIndex?.() ??
            fractionalIndex(null, user.documentMemberships[0].index),
        });
      },
      collect: (monitor) => ({
        isOverCursor: !!monitor.isOver(),
        isDragging: monitor.getItemType() === "userMembership",
      }),
    }
  );
}

/**
 * Hook for shared logic that allows dropping documents and collections onto archive section
 */
export function useDropToArchive() {
  const accept = ["document", "collection"];
  const { documents, collections, policies, undo } = useStores();
  const { t } = useTranslation();

  return useDropRef<
    DragObject,
    { isOverArchiveSection: boolean; isDragging: boolean }
  >({
    accept,
    drop: async (item, monitor) => {
      const type = monitor.getItemType();
      let model;

      if (type === "collection") {
        model = collections.get(item.id);
      } else {
        model = documents.get(item.id);
      }

      if (model) {
        await model.archive();
        undo.register({
          message:
            type === "collection"
              ? t("Collection archived")
              : t("Document archived"),
          undoMessage:
            type === "collection"
              ? t("Collection restored")
              : t("Document restored"),
          undo: async () => {
            await model.restore();
          },
        });
      }
    },
    canDrop: (item) => policies.abilities(item.id).archive,
    collect: (monitor) => ({
      isOverArchiveSection: !!monitor.isOver(),
      isDragging: monitor.canDrop(),
    }),
  });
}

export function useDropToUnpublish() {
  const { t } = useTranslation();
  const { policies, documents } = useStores();

  return useDropRef<DragObject, { isOver: boolean; canDrop: boolean }>({
    accept: "document",
    drop: async (item) => {
      const document = documents.get(item.id);
      if (!document) {
        return;
      }

      try {
        await document.unpublish({ detach: true });
        toast.success(
          t("Unpublished {{ documentName }}", {
            documentName: document.noun,
          })
        );
      } catch (err) {
        toast.error(errToString(err));
      }
    },
    canDrop: (item) => {
      const policy = policies.abilities(item.id);
      if (!policy) {
        return true; // optimistic, let the server check for the necessary permission.
      }

      return policy.unpublish;
    },
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop(),
    }),
  });
}
