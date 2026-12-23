import { Op, Transaction } from "sequelize";
import { DocumentPermission } from "@shared/types";
import {
  buildMoveLocationPath,
  findDocumentIndexInStructure,
} from "@shared/utils/documentMove";
import { toError } from "@shared/utils/error";
import { toHookContext } from "@server/context";
import Logger from "@server/logging/Logger";
import { traceFunction } from "@server/logging/tracing";
import {
  Document,
  Collection,
  Event,
  GroupMembership,
  Pin,
  UserMembership,
} from "@server/models";
import { afterCommit } from "@server/storage/transaction";
import type { Context } from "@server/types";

type Props = {
  /** Document which is being moved */
  document: Document;
  /** Destination collection to which the document is moved */
  collectionId: string | null;
  /** ID of parent under which the document is moved */
  parentDocumentId?: string | null;
  /** Position of moved document within document structure */
  index?: number;
  /** Event ID of a recent move being undone */
  undoEventId?: string;
};

type Result = {
  collections: Collection[];
  documents: Document[];
  collectionChanged: boolean;
  eventId?: string;
};

async function documentMover(
  ctx: Context,
  {
    document,
    collectionId,
    parentDocumentId = null,
    // convert undefined to null so parentId comparison treats them as equal
    index,
    undoEventId,
  }: Props
): Promise<Result> {
  const { user } = ctx.auth;
  const { transaction } = ctx;
  await Document.lockForStructureChange(document, transaction);

  const collectionChanged = collectionId !== document.collectionId;
  const previousCollectionId = document.collectionId;
  const previousParentDocumentId = document.parentDocumentId;
  const parentChanged = parentDocumentId !== previousParentDocumentId;
  const result: Result = {
    collections: [],
    documents: [],
    collectionChanged,
  };

  const [previousParent, destinationParent] = await Promise.all([
    parentChanged && previousParentDocumentId
      ? Document.findByPkWithCtx(ctx, previousParentDocumentId, {
          includeContent: false,
          includeViews: false,
        })
      : null,
    parentDocumentId
      ? Document.findByPkWithCtx(ctx, parentDocumentId, {
          includeContent: false,
          includeViews: false,
        })
      : null,
  ]);
  const previousParentRestricted =
    !!previousParent && !previousParent.inheritCollectionPermissions;
  const destinationParentRestricted =
    !!destinationParent && !destinationParent.inheritCollectionPermissions;

  // Load the current and the next collection upfront and lock them
  const collection = document.collectionId
    ? await Collection.findByPkWithCtx(ctx, document.collectionId, {
        includeMemberships: false,
        includeDocumentStructure: true,
        lock: Transaction.LOCK.NO_KEY_UPDATE,
        paranoid: false,
      })
    : null;

  let newCollection = collection;
  if (collectionChanged && collectionId) {
    newCollection = await Collection.findByPkWithCtx(ctx, collectionId, {
      includeMemberships: false,
      includeDocumentStructure: true,
      lock: Transaction.LOCK.NO_KEY_UPDATE,
    });
  } else if (!collectionId) {
    newCollection = null;
  }

  const sourcePath = buildMoveLocationPath({
    collectionName: collection?.name,
    structure: collection?.documentStructure,
    parentDocumentId: previousParentDocumentId,
    fallbackParentTitle:
      previousParent?.title ??
      (!parentChanged ? destinationParent?.title : null),
  });
  const fromIndexBeforeMove = document.publishedAt
    ? findDocumentIndexInStructure(
        collection?.documentStructure,
        document.id,
        previousParentDocumentId
      )
    : undefined;

  if (document.publishedAt) {
    // Remove the document from the current collection
    const response = await collection?.removeDocumentInStructure(document, {
      transaction,
      save: collectionChanged,
    });

    let documentJson = response?.[0];
    const fromIndex = response?.[1] || 0;

    if (!documentJson) {
      documentJson = await document.toNavigationNode({ transaction });
    }

    // if we're reordering from within the same parent
    // the original and destination collection are the same,
    // so when the initial item is removed above, the list will reduce by 1.
    // We need to compensate for this when reordering
    const toIndex =
      index !== undefined &&
      document.parentDocumentId === parentDocumentId &&
      document.collectionId === collectionId &&
      fromIndex < index
        ? index - 1
        : index;

    // Update the properties on the document record, this must be done after
    // the toIndex is calculated above
    document.collectionId = collectionId;
    document.parentDocumentId = parentDocumentId;
    document.lastModifiedById = user.id;
    document.updatedBy = user;

    if (newCollection) {
      // Add the document and it's tree to the new collection
      await newCollection.addDocumentToStructure(document, toIndex, {
        documentJson,
        transaction,
      });
    }
  } else {
    document.collectionId = collectionId;
    document.parentDocumentId = parentDocumentId;
    document.lastModifiedById = user.id;
    document.updatedBy = user;

    // A personal collection has no drafts, so a draft moved into it is published.
    if (newCollection?.isPersonal) {
      const siblings = parentDocumentId
        ? newCollection.getDocumentTree(parentDocumentId)?.children
        : newCollection.documentStructure;

      // Without an index the document is appended, as for a published move.
      await document.publish(ctx, {
        collectionId,
        index: index ?? siblings?.length,
      });
    }
  }

  if (collection && document.publishedAt) {
    result.collections.push(collection);
  }

  let childDocumentIds: string[] | undefined;
  const getChildDocumentIds = async () => {
    if (!childDocumentIds) {
      childDocumentIds = await document.findAllChildDocumentIds(undefined, {
        transaction,
        paranoid: false,
      });
    }
    return childDocumentIds;
  };

  // If moving under a restricted parent, synchronously restrict the document
  // and its descendants and copy the parent's memberships so access is never
  // leaked or temporarily dropped while background jobs run.
  if (destinationParentRestricted && parentDocumentId) {
    document.inheritCollectionPermissions = false;
    const descendants = await getChildDocumentIds();

    if (descendants.length > 0) {
      await Document.update(
        { inheritCollectionPermissions: false },
        {
          where: { id: descendants },
          transaction,
          silent: true,
        }
      );
    }

    const [parentUserMemberships, parentGroupMemberships] = await Promise.all([
      UserMembership.findRootMembershipsForDocument(
        parentDocumentId,
        undefined,
        { transaction }
      ),
      GroupMembership.findRootMembershipsForDocument(
        parentDocumentId,
        undefined,
        { transaction }
      ),
    ]);

    const publishedChildIds = descendants.length
      ? (
          await Document.unsafeFindAll({
            scope: null,
            attributes: ["id"],
            where: {
              id: descendants,
              publishedAt: { [Op.ne]: null },
            },
            transaction,
          })
        ).map((doc) => doc.id)
      : [];

    await Promise.all([
      ...parentUserMemberships.map((membership) =>
        UserMembership.recreateSourcedMemberships(membership, {
          transaction,
          documentId: document.id,
          childDocumentIds: publishedChildIds,
        })
      ),
      ...parentGroupMemberships.map((membership) =>
        GroupMembership.recreateSourcedMemberships(membership, {
          transaction,
          documentId: document.id,
          childDocumentIds: publishedChildIds,
        })
      ),
    ]);
  } else if (
    parentChanged &&
    previousParentRestricted &&
    !document.inheritCollectionPermissions
  ) {
    // Moving a restricted document out of a restricted parent keeps it
    // restricted so it does not leak to the collection. Promote inherited
    // memberships on this document to direct memberships so DocumentMovedProcessor
    // preserves access for existing members instead of stripping them.
    const [sourcedUserMemberships, sourcedGroupMemberships] = await Promise.all(
      [
        UserMembership.findAll({
          where: {
            documentId: document.id,
            sourceId: { [Op.ne]: null },
          },
          transaction,
        }),
        GroupMembership.findAll({
          where: {
            documentId: document.id,
            sourceId: { [Op.ne]: null },
          },
          transaction,
        }),
      ]
    );

    const directUserIds = new Set(
      (
        await UserMembership.findAll({
          attributes: ["userId"],
          where: { documentId: document.id, sourceId: null },
          transaction,
        })
      ).map((m) => m.userId)
    );
    const directGroupIds = new Set(
      (
        await GroupMembership.findAll({
          attributes: ["groupId"],
          where: { documentId: document.id, sourceId: null },
          transaction,
        })
      ).map((m) => m.groupId)
    );

    for (const membership of sourcedUserMemberships) {
      if (!directUserIds.has(membership.userId)) {
        membership.sourceId = null;
        await membership.save({ transaction, hooks: false });
        directUserIds.add(membership.userId);
      }
    }
    for (const membership of sourcedGroupMemberships) {
      if (!directGroupIds.has(membership.groupId)) {
        membership.sourceId = null;
        await membership.save({ transaction, hooks: false });
        directGroupIds.add(membership.groupId);
      }
    }

    const [adminUsers, adminGroups] = await Promise.all([
      UserMembership.count({
        where: {
          documentId: document.id,
          sourceId: null,
          permission: DocumentPermission.Admin,
        },
        transaction,
      }),
      GroupMembership.count({
        where: {
          documentId: document.id,
          sourceId: null,
          permission: DocumentPermission.Admin,
        },
        transaction,
      }),
    ]);

    if (adminUsers === 0 && adminGroups === 0) {
      await UserMembership.create(
        {
          documentId: document.id,
          userId: user.id,
          permission: DocumentPermission.Admin,
          createdById: user.id,
        },
        toHookContext(ctx)
      );
    }
  }

  // If the collection has changed then we also need to update the properties
  // on all of the documents children to reflect the new collectionId
  if (collectionChanged) {
    // Efficiently find the ID's of all the documents that are children of
    // the moved document and update in one query
    const descendants = await getChildDocumentIds();

    if (collectionId) {
      // Reload the collection to get relationship data
      newCollection = await Collection.findByPkWithCtx(ctx, collectionId, {
        includeDocumentStructure: true,
        rejectOnEmpty: true,
      });

      result.collections.push(newCollection);

      await Document.update(
        {
          collectionId: newCollection.id,
        },
        {
          transaction,
          where: {
            id: descendants,
          },
        }
      );
    } else {
      // document will be moved to drafts
      document.publishedAt = null;

      // point children's parent to moved document's parent
      await Document.update(
        {
          parentDocumentId: document.parentDocumentId,
        },
        {
          transaction,
          where: {
            id: descendants,
          },
        }
      );
    }

    // We must reload from the database to get the relationship data
    const documents = await Document.unsafeFindAll({
      where: {
        id: descendants,
      },
      transaction,
    });

    document.collection = newCollection;
    result.documents.push(
      ...documents.map((doc) => {
        if (newCollection) {
          doc.collection = newCollection;
        }
        return doc;
      })
    );

    // Remove pins of the moved documents to the previous collection, to prevent
    // a document being pinned from another collection. Pins are not shown for
    // documents in a personal collection, so pins to home are removed there too.
    const pins = await Pin.findAll({
      where: {
        documentId: [document.id, ...descendants],
        ...(newCollection?.isPersonal
          ? {}
          : { collectionId: previousCollectionId }),
      },
      transaction,
      lock: Transaction.LOCK.UPDATE,
    });

    for (const pin of pins) {
      await pin.destroyWithCtx(ctx);
    }
  }

  result.documents.push(document);

  const destinationPath = buildMoveLocationPath({
    collectionName: newCollection?.name,
    structure: newCollection?.documentStructure,
    parentDocumentId,
    fallbackParentTitle: destinationParent?.title,
  });
  const toIndexAfterMove = document.publishedAt
    ? findDocumentIndexInStructure(
        newCollection?.documentStructure,
        document.id,
        parentDocumentId
      )
    : undefined;

  await document.save({ transaction });

  const eventData = {
    collectionIds: result.collections.map((c) => c.id),
    documentIds: result.documents.map((d) => d.id),
    ...(sourcePath ? { sourcePath } : {}),
    ...(destinationPath ? { destinationPath } : {}),
    ...(fromIndexBeforeMove !== undefined
      ? { fromIndex: fromIndexBeforeMove }
      : {}),
    ...(toIndexAfterMove !== undefined ? { toIndex: toIndexAfterMove } : {}),
  };

  if (undoEventId) {
    // Only skip persisting the undo move when the caller actually owns and
    // removes the matching move event for this document.
    const deletedCount = await Event.destroy({
      where: {
        id: undoEventId,
        name: "documents.move",
        documentId: document.id,
        actorId: user.id,
        teamId: user.teamId,
      },
      transaction,
    });

    if (deletedCount > 0) {
      await afterCommit(transaction, async () => {
        try {
          await Event.schedule({
            name: "documents.move",
            modelId: document.id,
            documentId: document.id,
            collectionId: document.collectionId,
            teamId: document.teamId,
            actorId: user.id,
            authType: ctx.auth.type,
            ip: ctx.request?.ip,
            data: eventData,
          });
        } catch (err) {
          Logger.error("Failed to schedule undo move event", toError(err), {
            documentId: document.id,
          });
        }
      });

      return result;
    }
  }

  const moveEvent = await Event.createFromContext(ctx, {
    name: "documents.move",
    modelId: document.id,
    documentId: document.id,
    collectionId: document.collectionId,
    data: eventData,
  });
  result.eventId = moveEvent.id;

  // we need to send all updated models back to the client
  return result;
}

export default traceFunction({
  spanName: "documentMover",
})(documentMover);
