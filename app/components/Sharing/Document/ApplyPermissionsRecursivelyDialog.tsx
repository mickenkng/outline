import * as React from "react";
import { useTranslation } from "react-i18next";
import { v4 as uuidv4 } from "uuid";
import type Document from "~/models/Document";
import type DialogsStore from "~/stores/DialogsStore";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Text from "~/components/Text";

export interface ApplyPermissionsRecursivelyDialogProps {
  /** Description explaining which permission change is being applied. */
  description: string;
  /** Callback invoked with true for recursive application or false for this document only. */
  onSelect: (recursive: boolean) => void;
}

/**
 * Checks whether a document has any nested child documents.
 *
 * @param document the document to inspect.
 * @returns true when the document has one or more nested documents.
 */
export function hasNestedDocuments(document: Document): boolean {
  return document.children.length > 0 || document.childDocuments.length > 0;
}

/**
 * Prompts the user to choose whether a permission change should apply only to
 * the current document or recursively to all nested documents. When the
 * document has no nested documents, resolves immediately without opening a modal.
 *
 * @param dialogs the dialogs store used to present the confirmation modal.
 * @param options the target document and modal copy.
 * @returns a promise resolving to true (recursive), false (this document only), or null (cancelled).
 */
export function promptRecursivePermissions(
  dialogs: DialogsStore,
  {
    document,
    title,
    description,
  }: {
    document: Document;
    title: string;
    description: string;
  }
): Promise<boolean | null> {
  if (!hasNestedDocuments(document)) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    const modalId = `apply-permissions-recursively-${uuidv4()}`;

    const finish = (value: boolean | null) => {
      if (settled) {
        return;
      }
      settled = true;
      dialogs.closeModal(modalId);
      resolve(value);
    };

    dialogs.openModal({
      id: modalId,
      title,
      content: (
        <ApplyPermissionsRecursivelyDialog
          description={description}
          onSelect={finish}
        />
      ),
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      },
    });
  });
}

/**
 * Confirmation modal asking whether to apply document permission changes
 * recursively to nested documents or only to the current document.
 *
 * @param props the dialog description and selection callback.
 * @returns the rendered confirmation dialog.
 */
export function ApplyPermissionsRecursivelyDialog({
  description,
  onSelect,
}: ApplyPermissionsRecursivelyDialogProps) {
  const { t } = useTranslation();

  const handleCurrentOnly = React.useCallback(() => {
    onSelect(false);
  }, [onSelect]);

  const handleRecursive = React.useCallback(() => {
    onSelect(true);
  }, [onSelect]);

  return (
    <Flex gap={16} column>
      <Text type="secondary">{description}</Text>
      <Flex justify="flex-end" gap={8}>
        <Button type="button" onClick={handleCurrentOnly} neutral>
          {t("This document only")}
        </Button>
        <Button type="button" onClick={handleRecursive} autoFocus>
          {t("Apply to nested documents")}
        </Button>
      </Flex>
    </Flex>
  );
}
