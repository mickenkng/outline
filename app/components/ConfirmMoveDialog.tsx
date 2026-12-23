import { observer } from "mobx-react";
import * as React from "react";
import { Trans, useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { NavigationNode } from "@shared/types";
import { CollectionPermission } from "@shared/types";
import { errToString } from "@shared/utils/error";
import type Collection from "~/models/Collection";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Text from "~/components/Text";
import {
  buildMovePlan,
  countDescendantDocuments,
  describeDestinationLocation,
  describeSourceLocation,
  type MovableDocumentItem,
  type PlannedMoveEntry,
} from "~/components/Sidebar/lib/documentMove";
import useStores from "~/hooks/useStores";
import { AuthorizationError } from "~/utils/errors";

export interface ConfirmMoveDialogProps {
  /** The normalized, descendant-pruned documents to move. */
  items: MovableDocumentItem[];
  /** The destination collection model or personal collection placeholder. */
  collection?: Pick<Collection, "id" | "displayName" | "permission"> &
    Partial<Pick<Collection, "sortedDocuments" | "documents">>;
  /** The destination collection ID. */
  collectionId: string;
  /** The parent document ID to move under, or null/undefined for collection root. */
  parentDocumentId?: string | null;
  /** The target index within the destination parent or collection. */
  index?: number;
  /** Callback invoked after the move succeeds (e.g. expand target and clear selection). */
  onSuccess?: () => void;
}

/**
 * Confirmation modal shown when drag-and-dropping one or more documents in the
 * sidebar collection structure. Displays source and destination paths, any
 * collection permission changes, and registers a 15-second Undo action on confirm.
 *
 * @param props the move items, destination details, and success callback.
 * @returns the rendered confirmation dialog.
 */
function ConfirmMoveDialog({
  items,
  collection,
  collectionId,
  parentDocumentId,
  index,
  onSuccess,
}: ConfirmMoveDialogProps) {
  const { documents, dialogs, collections, undo } = useStores();
  const { t } = useTranslation();
  const [isSaving, setIsSaving] = React.useState(false);

  const destinationCollection = collections.get(collectionId) ?? collection;

  const accessMapping: Record<Partial<CollectionPermission> | "null", string> =
    {
      [CollectionPermission.Admin]: t("manage access"),
      [CollectionPermission.ReadWrite]: t("view and edit access"),
      [CollectionPermission.Read]: t("view only access"),
      null: t("no access"),
    };

  const destinationLabel = React.useMemo(() => {
    const destNodes =
      destinationCollection?.sortedDocuments ??
      destinationCollection?.documents;
    return (
      describeDestinationLocation(
        {
          collectionId,
          parentDocumentId: parentDocumentId ?? null,
          index,
        },
        destinationCollection?.displayName,
        destNodes,
        {
          topLabel: t("top"),
          afterLabel: (siblingTitle) =>
            t('after "{{ title }}"', { title: siblingTitle }),
        }
      ) ||
      destinationCollection?.displayName ||
      t("Destination")
    );
  }, [
    collectionId,
    destinationCollection?.displayName,
    destinationCollection?.documents,
    destinationCollection?.sortedDocuments,
    index,
    parentDocumentId,
    t,
  ]);

  const itemDetails = React.useMemo(
    () =>
      items.map((item) => {
        const sourceCollection = collections.get(item.collectionId);
        const sourceNodes =
          sourceCollection?.sortedDocuments ?? sourceCollection?.documents;
        const sourcePath =
          describeSourceLocation(
            item,
            sourceCollection?.displayName,
            sourceNodes
          ) || t("Current location");
        const docNode =
          item.node ?? sourceCollection?.findDocumentNode(item.id) ?? null;
        const nestedCount = countDescendantDocuments(docNode);

        return {
          item,
          sourceCollection,
          sourcePath,
          nestedCount,
        };
      }),
    [collections, items, t]
  );

  const uniqueSourcePaths = React.useMemo(
    () => Array.from(new Set(itemDetails.map((d) => d.sourcePath))),
    [itemDetails]
  );

  let permissionChangeDetail: {
    prevPermission: CollectionPermission | null | undefined;
    newPermission: CollectionPermission | null | undefined;
  } | null = null;

  if (destinationCollection) {
    for (const detail of itemDetails) {
      const doc = documents.get(detail.item.id);
      if (
        detail.sourceCollection &&
        detail.sourceCollection.id !== destinationCollection.id &&
        detail.sourceCollection.permission !==
          destinationCollection.permission &&
        !doc?.isDraft
      ) {
        permissionChangeDetail = {
          prevPermission: detail.sourceCollection.permission,
          newPermission: destinationCollection.permission,
        };
        break;
      }
    }
  }

  const handleCancel = React.useCallback(() => {
    dialogs.closeAllModals();
  }, [dialogs]);

  const handleSubmit = React.useCallback(
    async (ev: React.FormEvent) => {
      ev.preventDefault();
      if (isSaving || items.length === 0) {
        return;
      }

      setIsSaving(true);

      const affectedCollectionIds = new Set<string>([collectionId]);
      const collectionTrees = new Map<string, NavigationNode[]>();
      const fallbackParentIds = new Map<string, string | null>();

      for (const item of items) {
        if (item.collectionId) {
          affectedCollectionIds.add(item.collectionId);
        }
        const doc = documents.get(item.id);
        fallbackParentIds.set(item.id, doc?.parentDocumentId ?? null);
      }

      for (const cid of affectedCollectionIds) {
        const col = collections.get(cid);
        if (col?.documents) {
          collectionTrees.set(cid, col.documents);
        }
      }

      const plan = buildMovePlan(
        items,
        {
          collectionId,
          parentDocumentId: parentDocumentId ?? null,
          index,
        },
        collectionTrees,
        fallbackParentIds
      );

      const completed: Array<{
        entry: PlannedMoveEntry;
        eventId?: string;
      }> = [];

      try {
        for (const entry of plan) {
          const eventId = await documents.move({
            documentId: entry.forward.documentId,
            collectionId: entry.forward.collectionId,
            parentDocumentId: entry.forward.parentDocumentId,
            index: entry.forward.index,
          });
          completed.push({ entry, eventId });
        }

        await Promise.all(
          Array.from(affectedCollectionIds).map((cid) =>
            collections.get(cid)?.fetchDocuments({ force: true })
          )
        );

        onSuccess?.();
        dialogs.closeAllModals();
      } catch (err) {
        if (err instanceof AuthorizationError) {
          toast.error(
            items.length === 1
              ? t(
                  "You do not have permission to move {{ documentName }} to {{ destination }}",
                  {
                    documentName: items[0].title,
                    destination: destinationLabel,
                  }
                )
              : t(
                  "You do not have permission to move one or more selected documents"
                )
          );
        } else {
          toast.error(errToString(err));
        }

        if (completed.length > 0) {
          await Promise.all(
            Array.from(affectedCollectionIds).map((cid) =>
              collections.get(cid)?.fetchDocuments({ force: true })
            )
          );
          dialogs.closeAllModals();
        }
      } finally {
        setIsSaving(false);
      }

      if (completed.length > 0) {
        const movedCount = completed.length;
        const singleTitle = completed[0].entry.forward.title || t("Untitled");
        const collectionIdsToRefresh = Array.from(affectedCollectionIds);

        undo.register({
          message:
            movedCount === 1
              ? t('Moved "{{ title }}" to {{ destination }}', {
                  title: singleTitle,
                  destination: destinationLabel,
                })
              : t("Moved {{ count }} documents to {{ destination }}", {
                  count: movedCount,
                  destination: destinationLabel,
                }),
          undoMessage:
            movedCount === 1
              ? t("Document move undone")
              : t("Restored {{ count }} documents to previous location", {
                  count: movedCount,
                }),
          undo: async () => {
            for (let i = completed.length - 1; i >= 0; i -= 1) {
              const { entry, eventId } = completed[i];
              const undoStep = entry.undo;
              await documents.move({
                documentId: undoStep.documentId,
                collectionId: undoStep.collectionId,
                parentDocumentId: undoStep.parentDocumentId,
                index: undoStep.index,
                undoEventId: eventId,
              });
            }
            await Promise.all(
              collectionIdsToRefresh.map((cid) =>
                collections.get(cid)?.fetchDocuments({ force: true })
              )
            );
          },
        });
      }
    },
    [
      collectionId,
      collections,
      destinationLabel,
      dialogs,
      documents,
      index,
      isSaving,
      items,
      onSuccess,
      parentDocumentId,
      t,
      undo,
    ]
  );

  const isMultiple = items.length > 1;
  const singleDetail = itemDetails[0];

  return (
    <form onSubmit={handleSubmit}>
      <Flex gap={14} column>
        {isMultiple ? (
          <>
            <Text type="secondary">
              {t("Are you sure you want to move {{ count }} documents?", {
                count: items.length,
              })}
            </Text>
            <ItemList>
              {itemDetails.map((detail) => (
                <ItemRow key={detail.item.id}>
                  <ItemTitle>
                    {detail.item.title || t("Untitled")}
                    {detail.nestedCount > 0 && (
                      <NestedHint>
                        {" "}
                        {t("(+{{ count }} nested)", {
                          count: detail.nestedCount,
                        })}
                      </NestedHint>
                    )}
                  </ItemTitle>
                  {uniqueSourcePaths.length > 1 && (
                    <ItemSource>{detail.sourcePath}</ItemSource>
                  )}
                </ItemRow>
              ))}
            </ItemList>
          </>
        ) : (
          <Text type="secondary">
            <Trans
              defaults="Are you sure you want to move <em>{{ title }}</em>?"
              values={{
                title: singleDetail?.item.title || t("Untitled"),
              }}
              components={{
                em: <strong />,
              }}
            />
            {singleDetail && singleDetail.nestedCount > 0 && (
              <>
                {" "}
                {t("This includes {{ count }} nested document.", {
                  count: singleDetail.nestedCount,
                })}
              </>
            )}
          </Text>
        )}

        <LocationCard>
          <LocationRow>
            <LocationLabel>{t("From")}</LocationLabel>
            <LocationValue>
              {uniqueSourcePaths.length === 1
                ? uniqueSourcePaths[0]
                : t("{{ count }} locations", {
                    count: uniqueSourcePaths.length,
                  })}
            </LocationValue>
          </LocationRow>
          <LocationRow>
            <LocationLabel>{t("To")}</LocationLabel>
            <LocationValue>{destinationLabel}</LocationValue>
          </LocationRow>
        </LocationCard>

        {permissionChangeDetail && destinationCollection && (
          <PermissionNotice>
            <Trans
              defaults="Moving to the {{ newCollectionName }} collection will change permission for all workspace members from <em>{{ prevPermission }}</em> to <em>{{ newPermission }}</em>."
              values={{
                newCollectionName: destinationCollection.displayName,
                prevPermission:
                  accessMapping[
                    permissionChangeDetail.prevPermission || "null"
                  ],
                newPermission:
                  accessMapping[permissionChangeDetail.newPermission || "null"],
              }}
              components={{
                em: <strong />,
              }}
            />
          </PermissionNotice>
        )}

        <Flex justify="flex-end" gap={8}>
          <Button
            type="button"
            onClick={handleCancel}
            disabled={isSaving}
            neutral
          >
            {t("Cancel")}
          </Button>
          <Button type="submit" disabled={isSaving} autoFocus>
            {isSaving
              ? `${t("Moving")}…`
              : isMultiple
                ? t("Move {{ count }} documents", { count: items.length })
                : t("Move document")}
          </Button>
        </Flex>
      </Flex>
    </form>
  );
}

const LocationCard = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};
  font-size: 13px;
`;

const LocationRow = styled.div`
  display: flex;
  align-items: baseline;
  gap: 10px;
`;

const LocationLabel = styled.span`
  flex-shrink: 0;
  min-width: 40px;
  font-weight: 600;
  color: ${s("textTertiary")};
`;

const LocationValue = styled.span`
  color: ${s("text")};
  word-break: break-word;
`;

const ItemList = styled.ul`
  margin: 0;
  padding: 6px 10px;
  list-style: none;
  max-height: 180px;
  overflow-y: auto;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};
  display: flex;
  flex-direction: column;
  gap: 6px;
`;

const ItemRow = styled.li`
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
`;

const ItemTitle = styled.span`
  font-weight: 500;
  color: ${s("text")};
`;

const NestedHint = styled.span`
  font-weight: 400;
  color: ${s("textTertiary")};
`;

const ItemSource = styled.span`
  font-size: 12px;
  color: ${s("textSecondary")};
`;

const PermissionNotice = styled.div`
  padding: 10px 12px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  border-left: 3px solid ${s("warning")};
  color: ${s("textSecondary")};
  font-size: 13px;
  line-height: 1.45;
`;

export default observer(ConfirmMoveDialog);
