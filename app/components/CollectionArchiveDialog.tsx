import { observer } from "mobx-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type Collection from "~/models/Collection";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import { DocumentStructureTree } from "~/components/DocumentStructureTree";
import Text from "~/components/Text";

interface Props {
  collection: Collection;
  onSubmit: () => Promise<void>;
}

/**
 * Confirms collection archival and displays the full hierarchy of documents
 * within the collection that will also be archived.
 *
 * @param props the collection to archive and confirm callback.
 * @returns the archive confirmation dialog.
 */
export const CollectionArchiveDialog = observer(
  function CollectionArchiveDialog_({ collection, onSubmit }: Props) {
    const { t } = useTranslation();

    useEffect(() => {
      if (!collection.documents) {
        void collection.fetchDocuments();
      }
    }, [collection]);

    const nodes = collection.sortedDocuments ?? [];

    return (
      <ConfirmationDialog
        onSubmit={onSubmit}
        submitText={t("Archive")}
        savingText={`${t("Archiving")}…`}
      >
        <>
          <Text as="p" type="secondary">
            {t(
              "Archiving this collection will also archive all documents within it. Documents from the collection will no longer be visible in search results."
            )}
          </Text>
          {nodes.length > 0 && (
            <DocumentStructureTree
              nodes={nodes}
              label={t("Content to be archived")}
            />
          )}
        </>
      </ConfirmationDialog>
    );
  }
);
