import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeprecationValidation } from "@shared/validations";
import type Document from "~/models/Document";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import { DocumentStructureTree } from "~/components/DocumentStructureTree";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import useStores from "~/hooks/useStores";
import {
  buildDocumentForestForDialog,
  countNavigationNodeDescendants,
} from "~/utils/documentTree";

interface Props {
  count: number;
  documents?: Document[];
  onSubmit: (reason?: string) => Promise<void>;
}

/**
 * Confirms document archival with an optional reason and a tree preview of all
 * affected root and nested documents.
 *
 * @param props the document count, documents list, and archive callback.
 * @returns the archive confirmation form.
 */
export const DocumentArchiveDialog = observer(function DocumentArchiveDialog_({
  count,
  documents: targetDocuments = [],
  onSubmit,
}: Props) {
  const { t } = useTranslation();
  const { collections, documents } = useStores();
  const [reason, setReason] = useState("");

  useEffect(() => {
    const collectionIds = new Set<string>();
    for (const doc of targetDocuments) {
      if (doc.collectionId) {
        collectionIds.add(doc.collectionId);
      }
    }

    collectionIds.forEach((collectionId) => {
      const collection = collections.get(collectionId);
      if (collection && !collection.documents) {
        void collection.fetchDocuments();
      }
    });
  }, [targetDocuments, collections]);

  const nodes = buildDocumentForestForDialog(
    targetDocuments,
    (id) => collections.get(id),
    documents.orderedData
  );
  const nestedCount = countNavigationNodeDescendants(nodes);

  const handleSubmit = () => onSubmit(reason.trim() || undefined);

  return (
    <ConfirmationDialog
      onSubmit={handleSubmit}
      submitText={t("Archive")}
      savingText={`${t("Archiving")}…`}
    >
      <Flex column gap={12}>
        <div>
          {count === 1 && nestedCount === 0
            ? t(
                "Archiving this document will remove it from the collection and search results."
              )
            : count === 1
              ? t(
                  "Archiving this document will also archive {{ count }} nested document and remove them from the collection and search results.",
                  { count: nestedCount }
                )
              : t(
                  "Archiving these documents will remove them and any nested documents from their collections and search results."
                )}
        </div>
        {nodes.length > 0 && (
          <DocumentStructureTree
            nodes={nodes}
            label={t("Content to be archived")}
          />
        )}
        <Input
          name="reason"
          label={t("Reason (optional)")}
          placeholder={`${t("Add a reason")}…`}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          maxLength={DeprecationValidation.maxReasonLength}
          margin={0}
        />
      </Flex>
    </ConfirmationDialog>
  );
});
