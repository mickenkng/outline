import { difference, isEqual } from "es-toolkit";
import {
  DocumentPermission,
  type DocumentPreferences,
  type TextEditMode,
} from "@shared/types";
import { toHookContext } from "@server/context";
import { DocumentConflictError, ValidationError } from "@server/errors";
import { Document, Event, UserMembership } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { TextHelper } from "@server/models/helpers/TextHelper";
import { can } from "@server/policies";
import type { Context } from "@server/types";

type Props = {
  /** The existing document */
  document: Document;
  /** The new title */
  title?: string;
  /** The document icon */
  icon?: string | null;
  /** The document icon's color */
  color?: string | null;
  /** The new text content */
  text?: string;
  /** The version of the client editor that was used */
  editorVersion?: string;
  /** The ID of the template that was used */
  templateId?: string | null;
  /** If the document should be displayed full-width on the screen */
  fullWidth?: boolean;
  /** Display preferences for the document, merged with existing values */
  preferences?: DocumentPreferences | null;
  /** Whether insights should be visible on the document */
  insightsEnabled?: boolean;
  /** Whether the document inherits permissions from its parent collection */
  inheritCollectionPermissions?: boolean;
  /** Whether permission inheritance changes should apply recursively to nested documents */
  recursive?: boolean;
  /** The edit mode: "replace", "append", "prepend", or "patch" */
  editMode?: TextEditMode;
  /** The document revision the changes are based on, the update is rejected if it no longer matches */
  lastRevision?: number;
  /** The markdown text to find when using "patch" edit mode */
  findText?: string;
  /** Whether the document should be published to the collection */
  publish?: boolean;
  /** The ID of the collection to publish the document to */
  collectionId?: string | null;
  /** The reason the document is archived or deleted. */
  deprecatedReason?: string | null;
  /** The IDs of the users that own the document */
  ownerIds?: string[];
};

/**
 * This command updates document properties. To update collaborative text state
 * use documentCollaborativeUpdater.
 *
 * @param Props The properties of the document to update
 * @returns Document The updated document
 */
export default async function documentUpdater(
  ctx: Context,
  {
    document,
    title,
    icon,
    color,
    text,
    editorVersion,
    templateId,
    fullWidth,
    preferences,
    insightsEnabled,
    inheritCollectionPermissions,
    recursive = true,
    editMode,
    findText,
    lastRevision,
    publish,
    collectionId,
    deprecatedReason,
    ownerIds,
  }: Props
): Promise<Document> {
  const { user } = ctx.auth;
  const { transaction } = ctx;
  await Document.lockForStructureChange(document, transaction);

  const cId = collectionId || document.collectionId;
  const previousOwnerIds = document.ownerIds ?? [];
  const permissionInheritanceChanged =
    inheritCollectionPermissions !== undefined &&
    inheritCollectionPermissions !== document.inheritCollectionPermissions;

  if (permissionInheritanceChanged && inheritCollectionPermissions) {
    if (document.parentDocumentId) {
      const parentDocument = await Document.findByPkWithCtx(
        ctx,
        document.parentDocumentId,
        {
          includeContent: false,
          includeViews: false,
        }
      );

      if (parentDocument && !parentDocument.inheritCollectionPermissions) {
        throw ValidationError(
          "Cannot inherit collection permissions while a parent document has restricted access"
        );
      }
    }

    if (user.isGuest || !can(user, "readDocument", document.collection)) {
      throw ValidationError(
        "You must have access to the collection to inherit its permissions"
      );
    }
  }

  if (ownerIds) {
    await document.setOwnerIds(ctx, ownerIds);
  }

  document.fill({
    title: title?.trim(),
    icon,
    color,
    templateId: templateId || undefined,
    fullWidth,
    insightsEnabled,
    inheritCollectionPermissions,
  });
  if (preferences) {
    const nextPreferences = {
      ...document.preferences,
      ...preferences,
    };
    if (!isEqual(document.preferences ?? {}, nextPreferences)) {
      document.preferences = nextPreferences;
    }
  }
  if (text !== undefined) {
    document = DocumentHelper.applyMarkdownToDocument(
      document,
      await TextHelper.replaceImagesWithAttachments(ctx, text, user, {
        base64Only: true,
      }),
      editMode,
      findText,
      user.id
    );
  }

  // Serialize concurrent updates to the same document by taking a row-level
  // lock before writing. The wait is already bounded by the transaction's
  // lock_timeout. When lastRevision is provided it becomes part of the
  // predicate, so a document modified since that revision matches no row.
  if (transaction) {
    const locked = await Document.unscoped().findOne({
      attributes: ["id", "stateGeneration"],
      where: {
        id: document.id,
        ...(lastRevision !== undefined && { revisionCount: lastRevision }),
      },
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
      paranoid: false,
    });

    if (!locked && lastRevision !== undefined) {
      throw DocumentConflictError();
    }

    // The text was applied to state read before the lock, which must not be
    // saved over state of a later generation.
    if (
      locked &&
      text !== undefined &&
      locked.stateGeneration !== document.stateGeneration
    ) {
      throw DocumentConflictError("Document was modified during the update");
    }
  }

  if (deprecatedReason !== undefined) {
    // Reload under the lock so a concurrent restore cannot leave a stale note.
    await document.reload({ transaction, paranoid: false });
    if (document.isActive) {
      throw ValidationError("The document must be archived or deleted");
    }
    document.deprecatedReason = deprecatedReason?.trim() || null;
    // Keep the archive attribution and time shown in the banner unchanged.
    if (document.changed("deprecatedReason")) {
      await document.saveWithCtx(ctx, { silent: true });
    }
    return document;
  }

  const changed = document.changed();
  const { collection } = document;

  // Record editorVersion only alongside an actual change or publish so a
  // no-op save from a newer client does not bump updatedAt or revisionCount.
  if (editorVersion && (publish || changed)) {
    document.editorVersion = editorVersion;
  }

  if (publish && cId) {
    if (!document.collectionId) {
      document.collectionId = cId;
    }
    await document.publish(ctx, { collectionId: cId });
  } else if (changed) {
    document.lastModifiedById = user.id;
    document.updatedBy = user;
    await document.saveWithCtx(ctx);
  }

  if (permissionInheritanceChanged) {
    if (!inheritCollectionPermissions) {
      // Ensure the acting user has a direct manage membership on the document
      // (and its published descendants when recursive) so it cannot become inaccessible.
      const existingMembership = await UserMembership.findOneForUpdate(
        { documentId: document.id, userId: user.id },
        { transaction }
      );

      if (!existingMembership) {
        await UserMembership.create(
          {
            documentId: document.id,
            userId: user.id,
            permission: DocumentPermission.Admin,
            createdById: user.id,
          },
          { ...toHookContext(ctx), recursive }
        );
      } else if (
        existingMembership.permission !== DocumentPermission.Admin ||
        existingMembership.sourceId
      ) {
        const wasSourced = !!existingMembership.sourceId;
        existingMembership.permission = DocumentPermission.Admin;
        existingMembership.sourceId = null;
        await existingMembership.save({ ...toHookContext(ctx), recursive });

        if (wasSourced && recursive) {
          await UserMembership.recreateSourcedMemberships(existingMembership, {
            transaction,
          });
        }
      }
    }

    const childDocumentIds = recursive
      ? await document.findAllChildDocumentIds(undefined, {
          transaction,
          paranoid: false,
        })
      : [];

    if (childDocumentIds.length > 0) {
      await Document.update(
        { inheritCollectionPermissions },
        {
          where: { id: childDocumentIds },
          transaction,
          silent: true,
        }
      );
    }

    await Event.createFromContext(ctx, {
      name: "documents.permission_changed",
      documentId: document.id,
      collectionId: document.collectionId,
      data: {
        inheritCollectionPermissions: !!inheritCollectionPermissions,
        documentIds: [document.id, ...childDocumentIds],
      },
    });
  }

  if (document.ownerIds !== previousOwnerIds) {
    await document.grantOwnerAccess(
      ctx,
      difference(document.ownerIds, previousOwnerIds)
    );
  }

  // Publishing or changing permission inheritance can affect collection and
  // membership data. Reload in those cases so that policies stay accurate.
  if (
    publish ||
    permissionInheritanceChanged ||
    document.collection !== collection
  ) {
    return await Document.findByPkWithCtx(ctx, document.id, {
      rejectOnEmpty: true,
    });
  }

  return document;
}
