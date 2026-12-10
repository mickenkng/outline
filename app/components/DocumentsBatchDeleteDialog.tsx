import { observer } from "mobx-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type Document from "~/models/Document";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import { DocumentStructureTree } from "~/components/DocumentStructureTree";
import Flex from "~/components/Flex";
import useStores from "~/hooks/useStores";
import { buildDocumentForestForDialog } from "~/utils/documentTree";

interface Props {
  documents: Document[];
  onSubmit: () => Promise<void>;
}

/**
 * Confirms moving multiple selected documents to the trash, displaying the
 * full tree of affected root and nested documents.
 *
 * @param props the selected documents and delete callback.
 * @returns the batch delete confirmation dialog.
 */
export const DocumentsBatchDeleteDialog = observer(
  function DocumentsBatchDeleteDialog_({
    documents: targetDocuments,
    onSubmit,
  }: Props) {
    const { t } = useTranslation();
    const { collections, documents } = useStores();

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

    return (
      <ConfirmationDialog
        danger
        submitText={t("Delete")}
        savingText={`${t("Deleting")}…`}
        onSubmit={onSubmit}
      >
        <Flex column gap={12}>
          <div>
            {t(
              "Deleting these documents will move them and any nested documents to the trash."
            )}
          </div>
          {nodes.length > 0 && (
            <DocumentStructureTree
              nodes={nodes}
              label={t("Content to be deleted")}
            />
          )}
        </Flex>
      </ConfirmationDialog>
    );
  }
);
