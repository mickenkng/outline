import { observer } from "mobx-react";
import { MoreIcon, QuestionMarkIcon, UserIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled, { useTheme } from "styled-components";
import Squircle from "@shared/components/Squircle";
import { s } from "@shared/styles";
import { CollectionPermission, IconType } from "@shared/types";
import { determineIconType } from "@shared/utils/icon";
import type Collection from "~/models/Collection";
import type Document from "~/models/Document";
import type Share from "~/models/Share";
import Flex from "~/components/Flex";
import type { Option } from "~/components/InputSelect";
import { InputSelect } from "~/components/InputSelect";
import NudeButton from "~/components/NudeButton";
import Scrollable from "~/components/Scrollable";
import Text from "~/components/Text";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import useCurrentUser from "~/hooks/useCurrentUser";
import useMaxHeight from "~/hooks/useMaxHeight";
import usePolicy from "~/hooks/usePolicy";
import useRequest from "~/hooks/useRequest";
import useStores from "~/hooks/useStores";
import { Avatar, AvatarSize } from "../../Avatar";
import CollectionIcon from "../../Icons/CollectionIcon";
import Tooltip from "../../Tooltip";
import { Separator } from "../components";
import { ListItem } from "../components/ListItem";
import { Placeholder } from "../components/Placeholder";
import { showErrorToast } from "../components/toasts";
import { promptRecursivePermissions } from "./ApplyPermissionsRecursivelyDialog";
import DocumentMemberList from "./DocumentMemberList";
import PublicAccess from "./PublicAccess";

type Props = {
  /** The document being shared. */
  document: Document;
  /** List of users that have been invited during the current editing session */
  invitedInSession: string[];
  /** The existing share model, if any. */
  share: Share | null | undefined;
  /** The existing share parent model, if any. */
  sharedParent: Share | null | undefined;
  /** Callback fired when the popover requests to be closed. */
  onRequestClose: () => void;
  /** Whether the popover is visible. */
  visible: boolean;
  /** Whether the share data is currently loading. */
  loading: boolean;
};

const INHERIT_VALUE = "inherit";
const NO_ACCESS_VALUE = "none";

export const AccessControlList = observer(
  ({
    document,
    invitedInSession,
    share,
    sharedParent,
    onRequestClose,
    visible,
    loading,
  }: Props) => {
    const { t } = useTranslation();
    const theme = useTheme();
    const collection = document.collection;
    const usersInCollection = useUsersInCollection(collection);
    const user = useCurrentUser();
    const { dialogs, documents, groupMemberships, userMemberships, users } =
      useStores();
    const collectionSharingDisabled = document.collection?.sharing === false;
    const team = useCurrentTeam();
    const can = usePolicy(document);
    const canCollection = usePolicy(collection);
    const documentId = document.id;
    const ownerId = document.ownerId;
    const owner = ownerId ? users.get(ownerId) : undefined;
    const inheritsCollection = document.inheritCollectionPermissions !== false;
    const parentDocument = document.parentDocumentId
      ? documents.get(document.parentDocumentId)
      : undefined;
    const isParentRestricted =
      !!parentDocument && parentDocument.inheritCollectionPermissions === false;

    React.useEffect(() => {
      if (ownerId && !owner) {
        void users.fetch(ownerId);
      }
    }, [ownerId, owner, users]);

    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const publicAccessRef = React.useRef<HTMLDivElement | null>(null);
    const publicAccessHeight = publicAccessRef.current?.clientHeight || 0;
    const { maxHeight, calcMaxHeight } = useMaxHeight({
      elementRef: containerRef,
      maxViewportPercentage: 45,
      margin: 24,
    });

    // The current user is listed with the members when they have a membership.
    const isMember = document.members.some((member) => member.id === user.id);
    const hasMemberships =
      groupMemberships.inDocument(documentId)?.length > 0 ||
      document.members.length > 0;
    const showLoading = !hasMemberships && loading;

    React.useEffect(() => {
      calcMaxHeight();
    });

    const inheritedAccessLabel = React.useMemo(() => {
      if (collection?.permission === CollectionPermission.ReadWrite) {
        return t("Can edit");
      }
      if (collection?.permission === CollectionPermission.Read) {
        return t("Can view");
      }
      return t("Inherited");
    }, [collection?.permission, t]);

    const collectionInheritanceOptions = React.useMemo<Option[]>(
      () => [
        {
          type: "item",
          label: inheritedAccessLabel,
          value: INHERIT_VALUE,
        },
        { type: "separator" },
        {
          type: "item",
          label: t("No access"),
          value: NO_ACCESS_VALUE,
        },
      ],
      [inheritedAccessLabel, t]
    );

    const handleChangeCollectionInheritance = React.useCallback(
      async (value: string) => {
        const nextInherit = value === INHERIT_VALUE;
        if (nextInherit === inheritsCollection) {
          return;
        }

        const recursive = await promptRecursivePermissions(dialogs, {
          document,
          title: t("Apply permissions to nested documents?"),
          description: nextInherit
            ? t(
                "This document contains nested documents. Would you like to restore collection permissions recursively for all nested documents, or only for this document?"
              )
            : t(
                "This document contains nested documents. Would you like to remove collection permissions recursively for all nested documents, or only for this document?"
              ),
        });

        if (recursive === null) {
          return;
        }

        try {
          await document.save(
            {
              inheritCollectionPermissions: nextInherit,
            },
            { recursive }
          );
          await Promise.all([
            userMemberships.fetchDocumentMemberships({ id: document.id }),
            groupMemberships.fetchPage({ documentId: document.id }),
          ]);
          toast.success(
            nextInherit
              ? recursive
                ? t(
                    "Collection permissions restored for this document and its nested documents"
                  )
                : t("Collection permissions restored for this document")
              : recursive
                ? t(
                    "Collection permissions removed for this document and its nested documents"
                  )
                : t("Collection permissions removed for this document")
          );
        } catch (err) {
          showErrorToast(err);
        }
      },
      [
        dialogs,
        document,
        groupMemberships,
        inheritsCollection,
        t,
        userMemberships,
      ]
    );

    const canChangeCollectionInheritance =
      !!can.manageCollectionPermissions &&
      !collection?.isPersonal &&
      (inheritsCollection ||
        (!isParentRestricted && !user.isGuest && !!canCollection.readDocument));

    const renderCollectionAccessRow = () => {
      if (!collection || collection.isPersonal) {
        return null;
      }

      const showCollectionRow =
        !inheritsCollection ||
        !!collection.permission ||
        usersInCollection ||
        canChangeCollectionInheritance;

      if (!showCollectionRow) {
        return isMember ? null : (
          <ListItem
            image={<Avatar model={user} />}
            title={user.name}
            subtitle={t("You have full access")}
            actions={<AccessTooltip>{t("Can edit")}</AccessTooltip>}
          />
        );
      }

      const image = collection.permission ? (
        <Squircle color={theme.accent} size={AvatarSize.Medium}>
          <UserIcon color={theme.accentText} size={16} />
        </Squircle>
      ) : (
        <CollectionSquircle collection={collection} />
      );

      const title = collection.permission
        ? t("All members")
        : collection.displayName;

      const subtitle = !inheritsCollection
        ? isParentRestricted
          ? t("Restricted by parent document")
          : t("Does not inherit collection permissions")
        : collection.permission
          ? t("Everyone in the workspace")
          : t("Everyone in the collection");

      const tooltipContent = !inheritsCollection
        ? isParentRestricted
          ? t("Restricted by a parent document")
          : t("Does not inherit permissions from the collection")
        : undefined;

      return (
        <ListItem
          image={image}
          title={title}
          subtitle={subtitle}
          actions={
            canChangeCollectionInheritance ? (
              <div style={{ marginRight: -8 }}>
                <CollectionPermissionSelect
                  options={collectionInheritanceOptions}
                  value={inheritsCollection ? INHERIT_VALUE : NO_ACCESS_VALUE}
                  onChange={handleChangeCollectionInheritance}
                  label={t("Collection permissions")}
                  labelHidden
                  nude
                />
              </div>
            ) : (
              <AccessTooltip content={tooltipContent}>
                {inheritsCollection
                  ? collection.permission
                    ? inheritedAccessLabel
                    : t("Can view")
                  : t("No access")}
              </AccessTooltip>
            )
          }
        />
      );
    };

    return (
      <Wrapper>
        <ScrollableContainer
          ref={containerRef}
          hiddenScrollbars
          style={{
            maxHeight: maxHeight ? maxHeight - publicAccessHeight : undefined,
          }}
        >
          {document.isDraft ? (
            <>
              <ListItem
                image={<Avatar model={document.createdBy} />}
                title={document.createdBy?.name}
                actions={
                  <AccessTooltip content={t("Created the document")}>
                    {t("Can edit")}
                  </AccessTooltip>
                }
              />
              {showLoading ? (
                <Placeholder />
              ) : (
                <DocumentMemberList
                  document={document}
                  invitedInSession={invitedInSession}
                />
              )}
            </>
          ) : collection && canCollection.readDocument ? (
            <>
              {collection.isPersonal ? (
                isMember ? null : (
                  <ListItem
                    image={<Avatar model={user} />}
                    title={user.name}
                    subtitle={t("You have full access")}
                  />
                )
              ) : (
                renderCollectionAccessRow()
              )}
              {showLoading ? (
                <Placeholder />
              ) : (
                <DocumentMemberList
                  document={document}
                  invitedInSession={invitedInSession}
                />
              )}
            </>
          ) : (
            <>
              {owner && (
                <ListItem
                  image={<Avatar model={owner} />}
                  title={owner.name}
                  subtitle={t("Owner")}
                  actions={
                    <AccessTooltip
                      content={t("This document is in their personal space")}
                    >
                      {t("Can edit")}
                    </AccessTooltip>
                  }
                />
              )}
              {showLoading ? (
                <Placeholder />
              ) : (
                <DocumentMemberList
                  document={document}
                  invitedInSession={invitedInSession}
                />
              )}
              {!ownerId && inheritsCollection && (
                <ListItem
                  image={
                    <Squircle color={theme.accent} size={AvatarSize.Medium}>
                      <MoreIcon color={theme.accentText} size={16} />
                    </Squircle>
                  }
                  title={t("Other people")}
                  subtitle={t("Other workspace members may have access")}
                  actions={
                    <AccessTooltip
                      content={t(
                        "This document may be shared with more workspace members through a parent document or collection you do not have access to"
                      )}
                    />
                  }
                />
              )}
            </>
          )}
        </ScrollableContainer>
        {team.sharing && can.share && !collectionSharingDisabled && visible && (
          <Sticky>
            {document.members.length ? <Separator /> : null}
            <PublicAccess
              ref={publicAccessRef}
              document={document}
              share={share}
              sharedParent={sharedParent}
              onRequestClose={onRequestClose}
            />
          </Sticky>
        )}
      </Wrapper>
    );
  }
);

const AccessTooltip = ({
  children,
  content,
}: {
  children?: React.ReactNode;
  content?: string;
}) => {
  const { t } = useTranslation();

  return (
    <Flex align="center" gap={2}>
      <Text type="secondary" size="small">
        {children}
      </Text>
      <Tooltip content={content ?? t("Access inherited from collection")}>
        <NudeButton size={18}>
          <QuestionMarkIcon size={18} />
        </NudeButton>
      </Tooltip>
    </Flex>
  );
};

const CollectionSquircle = ({ collection }: { collection: Collection }) => {
  const theme = useTheme();
  const iconType = determineIconType(collection.icon)!;
  const squircleColor =
    iconType === IconType.SVG ? collection.color! : theme.slateLight;
  const iconSize = iconType === IconType.SVG ? 16 : 22;

  return (
    <Squircle color={squircleColor} size={AvatarSize.Medium}>
      <CollectionIcon
        collection={collection}
        color={theme.white}
        size={iconSize}
      />
    </Squircle>
  );
};

function useUsersInCollection(collection?: Collection) {
  const { users, memberships } = useStores();
  const fetchMemberships = React.useCallback(
    () => memberships.fetchPage({ limit: 1, id: collection!.id }),
    [memberships, collection]
  );
  const { request } = useRequest(fetchMemberships);

  React.useEffect(() => {
    if (collection && !collection.permission) {
      void request();
    }
  }, [collection, request]);

  return collection
    ? collection.permission
      ? true
      : users.inCollection(collection.id).length > 1
    : false;
}

const CollectionPermissionSelect = styled(InputSelect)`
  color: ${s("textSecondary")};
`;

const Wrapper = styled(Flex)`
  flex-direction: column;
`;

const Sticky = styled.div`
  background: ${s("menuBackground")};
  position: sticky;
  bottom: 0;
`;

const ScrollableContainer = styled(Scrollable)`
  padding: 12px 24px;
  margin: -12px -24px;
`;
