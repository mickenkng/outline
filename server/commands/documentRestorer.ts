import { Op, Transaction } from "sequelize";
import { traceFunction } from "@server/logging/tracing";
import { ParamRequiredError, ValidationError } from "@server/errors";
import { Collection, Document, Revision } from "@server/models";
import { authorize, can } from "@server/policies";
import type { Context } from "@server/types";
import removeIndexCollision from "@server/utils/removeIndexCollision";

type Props = {
  /** The document to restore. Must be loaded with `paranoid: false`. */
  document: Document;
  /** Destination collection to restore into. Defaults to the original collection. */
  collectionId?: string | null;
  /** Revision to restore the document's content from, when not archived or deleted. The collection is not changed. */
  revisionId?: string | null;
};

/**
 * Restores a previously archived or deleted document, or restores an active
 * document's content to a specific revision. Archived and deleted documents
 * are re-attached to the destination collection's structure. When restoring a
 * document to its own deleted collection, the collection and the ancestor
 * chain leading to the document are restored as well. Authorizes the acting
 * user against the document before any other check.
 *
 * @param ctx the context, providing the acting user and transaction.
 * @param props the document and restore options.
 * @returns the restored document.
 * @throws AuthorizationError if the user cannot restore the document.
 * @throws ValidationError if the destination collection is not active and cannot be restored.
 * @throws NotFoundError if the given revision does not exist.
 */
async function documentRestorer(
  ctx: Context,
  { document, collectionId, revisionId }: Props
): Promise<Document> {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  if (!document.deletedAt && !document.archivedAt) {
    // restore an active document to a specific revision
    authorize(user, "update", document);
    if (!revisionId) {
      throw ParamRequiredError("revisionId is required");
    }

    const revision = await Revision.findByPk(revisionId, {
      transaction,
      rejectOnEmpty: true,
    });
    authorize(document, "restore", revision);

    // read the state under a row lock, so the collaboration server cannot
    // create it from the pre-restore content before this commits
    const { state } = await Document.unscoped().findOne({
      attributes: ["id", "state"],
      where: { id: document.id },
      transaction,
      lock: Transaction.LOCK.NO_KEY_UPDATE,
      paranoid: false,
      rejectOnEmpty: true,
    });
    document.state = state;

    await document.restoreFromRevision(revision);
    await document.saveWithCtx(ctx, undefined, { name: "restore" });
    return document;
  }

  authorize(user, document.deletedAt ? "restore" : "unarchive", document);

  const sourceCollectionId = document.collectionId;
  const destCollectionId = collectionId ?? sourceCollectionId;

  const srcCollection = sourceCollectionId
    ? await Collection.findByPk(sourceCollectionId, {
        userId: user.id,
        includeDocumentStructure: true,
        paranoid: false,
        transaction,
      })
    : undefined;

  let destCollection = destCollectionId
    ? await Collection.findByPk(destCollectionId, {
        userId: user.id,
        includeDocumentStructure: true,
        paranoid: false,
        transaction,
      })
    : undefined;

  // When restoring a document to its own deleted collection, restore the
  // collection and the ancestor path leading to this document so its original
  // hierarchy is preserved.
  if (
    destCollection &&
    destCollection.deletedAt &&
    destCollection.id === sourceCollectionId &&
    can(user, "restore", destCollection)
  ) {
    await restoreDeletedCollectionForDocument(ctx, destCollection, document);
    destCollection = await Collection.findByPk(destCollection.id, {
      userId: user.id,
      includeDocumentStructure: true,
      transaction,
      rejectOnEmpty: true,
    });
  }

  if (!destCollection?.isActive) {
    throw ValidationError(
      "Unable to restore, the collection may have been deleted or archived"
    );
  }
  if (
    document.inheritCollectionPermissions !== false ||
    destCollection.id !== sourceCollectionId
  ) {
    authorize(user, "updateDocument", destCollection);
  }

  if (sourceCollectionId && sourceCollectionId !== destCollection.id) {
    authorize(user, "updateDocument", srcCollection);
    await srcCollection?.removeDocumentInStructure(document, {
      save: true,
      transaction,
    });
  }

  // restore a previously archived or deleted document
  await document.restoreTo(ctx, { collectionId: destCollection.id });

  return document;
}

/**
 * Restores a deleted collection and the ancestor document chain leading to the
 * target document, pruning unrelated deleted documents from the collection's
 * active structure.
 *
 * @param ctx the request context with user and transaction.
 * @param collection the deleted collection to restore.
 * @param document the target document being restored.
 */
async function restoreDeletedCollectionForDocument(
  ctx: Context,
  collection: Collection,
  document: Document
): Promise<void> {
  const { user } = ctx.auth;
  const { transaction } = ctx;

  // Walk up parentDocumentId in the same collection to collect inactive ancestors.
  const ancestors: Document[] = [];
  const visited = new Set<string>([document.id]);
  let currentParentId = document.parentDocumentId;

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = await Document.unscoped().findOne({
      where: {
        id: currentParentId,
        teamId: document.teamId,
        collectionId: collection.id,
      },
      paranoid: false,
      transaction,
    });

    if (!parent) {
      break;
    }

    if (parent.deletedAt || parent.archivedAt) {
      ancestors.unshift(parent);
    }

    currentParentId = parent.parentDocumentId;
  }

  // Restore the collection itself without bulk-restoring unrelated documents.
  await collection.restore({ transaction });
  collection.archivedAt = null;
  collection.archivedById = null;
  collection.deprecatedReason = null;
  collection.changed("deprecatedReason", true);
  if (collection.index) {
    collection.index = await removeIndexCollision(
      collection.teamId,
      collection.index,
      { transaction }
    );
  }
  await collection.saveWithCtx(ctx, undefined, {
    name: "restore",
    data: { restoreDocuments: false },
  });

  // Restore ancestors top-down so parent references are active before children.
  for (const ancestor of ancestors) {
    if (ancestor.deletedAt) {
      await ancestor.restore({ transaction });
    }
    ancestor.archivedAt = null;
    ancestor.deprecatedReason = null;
    ancestor.changed("deprecatedReason", true);
    ancestor.lastModifiedById = user.id;
    ancestor.updatedBy = user;
    await ancestor.saveWithCtx(ctx, undefined, { name: "restore" });
  }

  // Retain only active published documents in documentStructure, plus the
  // target document and any co-deleted descendants about to be restored.
  const activeDocs = await Document.unsafeFindAll({
    scope: "published",
    attributes: ["id"],
    where: {
      teamId: collection.teamId,
      collectionId: collection.id,
      archivedAt: { [Op.is]: null },
    },
    transaction,
  });
  const activeDocIds = new Set(activeDocs.map((doc) => doc.id));

  if (document.publishedAt) {
    activeDocIds.add(document.id);
    if (document.deletedAt) {
      const coDeletedDescendantIds = await findCoDeletedDescendantIds(
        document,
        transaction
      );
      coDeletedDescendantIds.forEach((id) => activeDocIds.add(id));
    }
  }

  await collection.pruneDocumentStructure(activeDocIds, { transaction });

  // Ensure every restored published ancestor exists in documentStructure even
  // if it was removed prior to the collection being deleted.
  // `addDocumentToStructure` is a no-op if the document is already present.
  for (const ancestor of ancestors) {
    if (ancestor.publishedAt) {
      await collection.addDocumentToStructure(ancestor, undefined, {
        transaction,
      });
    }
  }
}

/**
 * Finds IDs of descendant documents that share the exact `deletedAt` timestamp
 * with the given document.
 *
 * @param document the deleted root document.
 * @param transaction optional database transaction.
 * @returns list of co-deleted descendant document IDs.
 */
async function findCoDeletedDescendantIds(
  document: Document,
  transaction?: Transaction | null
): Promise<string[]> {
  if (!document.deletedAt) {
    return [];
  }

  const deletedAt = document.deletedAt;
  const result: string[] = [];
  const visited = new Set<string>([document.id]);
  let parentIds = [document.id];

  while (parentIds.length > 0) {
    const children = await Document.unsafeFindAll({
      scope: null,
      attributes: ["id"],
      where: {
        teamId: document.teamId,
        parentDocumentId: parentIds,
        deletedAt,
      },
      paranoid: false,
      transaction,
    });

    const nextParentIds: string[] = [];
    for (const child of children) {
      if (!visited.has(child.id)) {
        visited.add(child.id);
        result.push(child.id);
        nextParentIds.push(child.id);
      }
    }
    parentIds = nextParentIds;
  }

  return result;
}

export default traceFunction({
  spanName: "documentRestorer",
})(documentRestorer);
