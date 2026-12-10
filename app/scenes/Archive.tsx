import { observer } from "mobx-react";
import { ArchiveIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import Empty from "~/components/Empty";
import Heading from "~/components/Heading";
import Scene from "~/components/Scene";
import { StructuredDocumentList } from "~/components/StructuredDocumentList";
import Subheading from "~/components/Subheading";
import useStores from "~/hooks/useStores";

function Archive() {
  const { t } = useTranslation();
  const { collections, documents } = useStores();
  return (
    <Scene icon={<ArchiveIcon />} title={t("Archive")}>
      <Heading>{t("Archive")}</Heading>
      <StructuredDocumentList
        documents={documents.archived}
        collections={collections.archived}
        fetch={documents.fetchArchived}
        fetchCollections={collections.fetchArchived}
        heading={<Subheading sticky>{t("Documents")}</Subheading>}
        empty={
          <Empty>{t("The document archive is empty at the moment.")}</Empty>
        }
        showTemplate
      />
    </Scene>
  );
}

export default observer(Archive);
