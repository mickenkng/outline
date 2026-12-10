import { observer } from "mobx-react";
import { useEffect } from "react";
import { useTranslation, Trans } from "react-i18next";
import { useHistory } from "react-router-dom";
import type Collection from "~/models/Collection";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import { DocumentStructureTree } from "~/components/DocumentStructureTree";
import Text from "~/components/Text";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import useStores from "~/hooks/useStores";
import { homePath } from "~/utils/routeHelpers";

type Props = {
  collection: Collection;
  onSubmit: () => void;
};

function CollectionDeleteDialog({ collection, onSubmit }: Props) {
  const team = useCurrentTeam();
  const { ui, undo } = useStores();
  const history = useHistory();
  const { t } = useTranslation();

  useEffect(() => {
    if (!collection.documents) {
      void collection.fetchDocuments();
    }
  }, [collection]);

  const handleSubmit = async () => {
    const redirect = collection.id === ui.activeCollectionId;

    if (redirect) {
      history.push(homePath());
    }

    await collection.delete();
    onSubmit();
    undo.register({
      message: t("Collection moved to trash"),
      undoMessage: t("Collection restored"),
      undo: async () => {
        await collection.restore();
      },
    });
  };

  const nodes = collection.sortedDocuments ?? [];

  return (
    <ConfirmationDialog
      onSubmit={handleSubmit}
      submitText={t("I’m sure – Delete")}
      savingText={`${t("Deleting")}…`}
      danger
    >
      <>
        <Text as="p" type="secondary">
          <Trans
            defaults="Are you sure about that? Deleting the <em>{{collectionName}}</em> collection will move the collection and all published documents within it to the trash, where they can be restored."
            values={{
              collectionName: collection.displayName,
            }}
            components={{
              em: <strong />,
            }}
          />
        </Text>
        {nodes.length > 0 && (
          <DocumentStructureTree
            nodes={nodes}
            label={t("Content to be deleted")}
          />
        )}
        {team.defaultCollectionId === collection.id ? (
          <Text as="p" type="secondary">
            <Trans
              defaults="Also, <em>{{collectionName}}</em> is being used as the start view – deleting it will reset the start view to the Home page."
              values={{
                collectionName: collection.displayName,
              }}
              components={{
                em: <strong />,
              }}
            />
          </Text>
        ) : null}
      </>
    </ConfirmationDialog>
  );
}

export default observer(CollectionDeleteDialog);
