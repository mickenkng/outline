import { observer } from "mobx-react";
import {
  CollapsedIcon,
  CollectionIcon as DefaultCollectionIcon,
  DocumentIcon as OutlineDocumentIcon,
  RestoreIcon,
} from "outline-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import styled from "styled-components";
import { Pagination } from "@shared/constants";
import { ellipsis, hover, s } from "@shared/styles";
import { errToString, toError } from "@shared/utils/error";
import type Collection from "~/models/Collection";
import type Document from "~/models/Document";
import Badge from "~/components/Badge";
import Button from "~/components/Button";
import DelayedMount from "~/components/DelayedMount";
import DocumentBreadcrumb from "~/components/DocumentBreadcrumb";
import DocumentListItem from "~/components/DocumentListItem";
import DocumentSelectionToolbar from "~/components/DocumentSelectionToolbar";
import Flex from "~/components/Flex";
import CollectionIcon from "~/components/Icons/CollectionIcon";
import ErrorComponent from "~/components/List/Error";
import PlaceholderList from "~/components/List/Placeholder";
import { ModelSelectionProvider } from "~/components/ModelSelectionContext";
import NudeButton from "~/components/NudeButton";
import { Waypoint } from "~/components/Waypoint";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import CollectionMenu from "~/menus/CollectionMenu";
import {
  buildStructuredDocumentGroups,
  type StructuredDocumentGroup,
  type StructuredDocumentNode,
} from "~/utils/documentTree";
import { collectionPath } from "~/utils/routeHelpers";

interface Props {
  /** Documents to display in their collection and parent-child structure. */
  documents: Document[];
  /** Explicit collections to include as groups (e.g. deleted or archived collections). */
  collections?: Collection[];
  /** Paginated document fetch function. */
  // oxlint-disable-next-line no-explicit-any
  fetch: (options: Record<string, any>) => Promise<Document[] | undefined>;
  /** Optional fetch function to load deleted or archived collections. */
  fetchCollections?: () => Promise<Collection[] | undefined>;
  /** Query options forwarded to `fetch`. */
  // oxlint-disable-next-line no-explicit-any
  options?: Record<string, any>;
  /** Optional heading rendered above the groups when non-empty. */
  heading?: React.ReactNode;
  /** Empty state element displayed when there are no groups or documents. */
  empty?: React.JSX.Element;
  /** Whether to show template badges in document rows. */
  showTemplate?: boolean;
}

/**
 * Renders Trash or Archive documents grouped by collection and nested
 * according to their parent-child hierarchy, with direct collection restore
 * actions and infinite-scroll pagination.
 *
 * @param props documents, collections, fetch callbacks, and display options.
 * @returns the structured document list element.
 */
export const StructuredDocumentList = observer(
  function StructuredDocumentList_({
    documents,
    collections: explicitCollections = [],
    fetch,
    fetchCollections,
    options,
    heading,
    empty,
    showTemplate,
  }: Props) {
    const { t } = useTranslation();
    const { collections, policies } = useStores();
    const [isFetching, setIsFetching] = useState(true);
    const [isFetchingInitial, setIsFetchingInitial] = useState(
      () => !documents.length && !explicitCollections.length
    );
    const [offset, setOffset] = useState(0);
    const [allowLoadMore, setAllowLoadMore] = useState(true);
    const [error, setError] = useState<Error | undefined>();
    const [retryCount, setRetryCount] = useState(0);

    const optionsKey = JSON.stringify(options ?? {});

    const fetchPage = useCallback(
      async (nextOffset: number) => {
        setIsFetching(true);
        setError(undefined);
        try {
          const results = await fetch({
            limit: Pagination.defaultLimit,
            offset: nextOffset,
            ...options,
          });

          if (!results || results.length < Pagination.defaultLimit) {
            setAllowLoadMore(false);
          } else {
            setOffset(nextOffset + Pagination.defaultLimit);
            setAllowLoadMore(true);
          }
        } catch (err) {
          setError(toError(err));
        } finally {
          setIsFetching(false);
          setIsFetchingInitial(false);
        }
      },
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      [fetch, optionsKey]
    );

    useEffect(() => {
      setOffset(0);
      setAllowLoadMore(true);
      void fetchPage(0);
      if (fetchCollections) {
        void fetchCollections().catch(() => {
          // Non-fatal: documents remain visible even if collections list fails.
        });
      }
    }, [fetchPage, fetchCollections, retryCount]);

    const groups = buildStructuredDocumentGroups(
      documents,
      explicitCollections,
      (id) => collections.get(id)
    );

    // Load collection document structures so active ancestor paths can be
    // resolved for individually deleted or archived child documents.
    const collectionIdsKey = groups
      .map((group) => group.collectionId)
      .filter((id): id is string => !!id)
      .join(",");

    useEffect(() => {
      if (!collectionIdsKey) {
        return;
      }
      for (const collectionId of collectionIdsKey.split(",")) {
        const collection = collections.get(collectionId);
        if (collection && !collection.documents) {
          void collection.fetchDocuments().catch(() => {
            // Ignore when viewer cannot read the collection structure.
          });
        }
      }
    }, [collectionIdsKey, collections]);

    const itemIds = useMemo(
      () =>
        documents
          .filter((document) => policies.abilities(document.id).update)
          .map((document) => document.id),
      [documents, policies]
    );

    const handleLoadMore = useCallback(() => {
      if (!isFetching && allowLoadMore) {
        void fetchPage(offset);
      }
    }, [isFetching, allowLoadMore, fetchPage, offset]);

    const handleRetry = useCallback(() => {
      setRetryCount((count) => count + 1);
    }, []);

    if (error && !groups.length) {
      return <ErrorComponent error={error} retry={handleRetry} />;
    }

    if (isFetchingInitial && !groups.length) {
      return (
        <DelayedMount>
          <PlaceholderList count={5} />
        </DelayedMount>
      );
    }

    if (!groups.length && !isFetching) {
      return empty ?? null;
    }

    return (
      <ModelSelectionProvider
        items={itemIds}
        toolbar={<DocumentSelectionToolbar />}
      >
        <div aria-label={t("Documents")}>
          {heading}
          {groups.map((group) => (
            <CollectionGroupSection
              key={group.collectionId ?? "no-collection"}
              group={group}
              showTemplate={showTemplate}
            />
          ))}
          {allowLoadMore && (
            <Waypoint
              key={offset}
              onEnter={handleLoadMore}
              rootMargin="0px 0px 100px 0px"
            />
          )}
          {isFetching && groups.length > 0 && (
            <DelayedMount>
              <PlaceholderList count={2} />
            </DelayedMount>
          )}
        </div>
      </ModelSelectionProvider>
    );
  }
);

interface GroupSectionProps {
  group: StructuredDocumentGroup;
  showTemplate?: boolean;
}

const CollectionGroupSection = observer(function CollectionGroupSection_({
  group,
  showTemplate,
}: GroupSectionProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const [isRestoring, setIsRestoring] = useState(false);
  const canCollection = usePolicy(group.collection);

  const handleToggle = useCallback(() => {
    setExpanded((value) => !value);
  }, []);

  const handleRestoreCollection = useCallback(async () => {
    if (!group.collection || isRestoring) {
      return;
    }

    setIsRestoring(true);
    try {
      await group.collection.restore();
      toast.success(t("Collection restored"));
    } catch (err) {
      toast.error(errToString(err));
    } finally {
      setIsRestoring(false);
    }
  }, [group.collection, isRestoring, t]);

  const collection = group.collection;
  const canRestoreCollection =
    !!collection &&
    (collection.isDeleted || collection.isArchived) &&
    !!canCollection.restore;

  const titleContent = collection ? (
    collection.isPersonal ? (
      <GroupName>{collection.displayName}</GroupName>
    ) : (
      <GroupLink to={collectionPath(collection)}>
        {collection.displayName}
      </GroupLink>
    )
  ) : group.isCollectionDeleted ? (
    <GroupName>{t("Deleted collection")}</GroupName>
  ) : (
    <GroupName>{t("No collection")}</GroupName>
  );

  return (
    <GroupContainer>
      <GroupHeader align="center" justify="space-between" gap={8}>
        <GroupHeaderLeft align="center" gap={6}>
          <ToggleButton
            type="button"
            onClick={handleToggle}
            aria-expanded={expanded}
            aria-label={expanded ? t("Collapse") : t("Expand")}
          >
            <Chevron $expanded={expanded} size={18} />
          </ToggleButton>
          <GroupIcon>
            {collection ? (
              <CollectionIcon collection={collection} expanded />
            ) : group.isCollectionDeleted ? (
              <DefaultCollectionIcon size={20} />
            ) : (
              <OutlineDocumentIcon size={20} />
            )}
          </GroupIcon>
          {titleContent}
          {collection?.isDeleted ? (
            <Badge>{t("Deleted")}</Badge>
          ) : collection?.isArchived ? (
            <Badge>{t("Archived")}</Badge>
          ) : null}
          {group.totalDocuments > 0 && (
            <GroupCount>
              {t("{{ count }} document", { count: group.totalDocuments })}
            </GroupCount>
          )}
        </GroupHeaderLeft>
        {collection && (
          <GroupActions align="center" gap={4}>
            {canRestoreCollection && (
              <RestoreButton
                type="button"
                onClick={handleRestoreCollection}
                disabled={isRestoring}
                icon={<RestoreIcon size={16} />}
                neutral
              >
                {isRestoring ? `${t("Restoring")}…` : t("Restore collection")}
              </RestoreButton>
            )}
            <CollectionMenu collection={collection} />
          </GroupActions>
        )}
      </GroupHeader>

      {expanded && (
        <GroupBody role="tree">
          {group.roots.length > 0 ? (
            group.roots.map((node) => (
              <StructuredDocumentTreeItem
                key={node.document.id}
                node={node}
                depth={0}
                showTemplate={showTemplate}
              />
            ))
          ) : (
            <EmptyGroupNote>
              {t("No matching documents in this collection.")}
            </EmptyGroupNote>
          )}
        </GroupBody>
      )}
    </GroupContainer>
  );
});

interface TreeItemProps {
  node: StructuredDocumentNode;
  depth: number;
  showTemplate?: boolean;
}

const StructuredDocumentTreeItem = observer(
  function StructuredDocumentTreeItem_({
    node,
    depth,
    showTemplate,
  }: TreeItemProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(true);
    const hasChildren = node.children.length > 0;
    const hasExternalParent = depth === 0 && !!node.document.parentDocumentId;

    const handleToggle = useCallback(() => {
      setExpanded((value) => !value);
    }, []);

    return (
      <TreeNodeContainer
        role="treeitem"
        aria-expanded={hasChildren ? expanded : undefined}
        aria-level={depth + 1}
        $depth={depth}
      >
        <TreeRow>
          <TreeControlSlot>
            {hasChildren ? (
              <ToggleButton
                type="button"
                onClick={handleToggle}
                aria-expanded={expanded}
                aria-label={expanded ? t("Collapse") : t("Expand")}
              >
                <Chevron $expanded={expanded} size={18} />
              </ToggleButton>
            ) : depth > 0 ? (
              <BranchConnector aria-hidden="true" />
            ) : null}
          </TreeControlSlot>
          <ItemWrapper>
            {hasExternalParent && (
              <ParentPathHint>
                <DocumentBreadcrumb document={node.document} onlyText />
              </ParentPathHint>
            )}
            <DocumentListItem
              document={node.document}
              showCollection={false}
              showPublished={false}
              showDraft={showTemplate}
            />
          </ItemWrapper>
        </TreeRow>
        {hasChildren && expanded && (
          <ChildrenGroup role="group">
            {node.children.map((child) => (
              <StructuredDocumentTreeItem
                key={child.document.id}
                node={child}
                depth={depth + 1}
                showTemplate={showTemplate}
              />
            ))}
          </ChildrenGroup>
        )}
      </TreeNodeContainer>
    );
  }
);

const GroupContainer = styled.section`
  margin-top: 16px;
  margin-bottom: 20px;
`;

const GroupHeader = styled(Flex)`
  padding: 6px 8px;
  margin: 0 -8px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};
`;

const GroupHeaderLeft = styled(Flex)`
  min-width: 0;
  flex: 1;
`;

const GroupIcon = styled.span`
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: ${s("textSecondary")};
`;

const GroupName = styled.span`
  font-weight: 600;
  font-size: 14px;
  color: ${s("text")};
  ${ellipsis()}
`;

const GroupLink = styled(Link)`
  font-weight: 600;
  font-size: 14px;
  color: ${s("text")};
  ${ellipsis()}

  &:${hover} {
    text-decoration: underline;
  }
`;

const GroupCount = styled.span`
  font-size: 12px;
  color: ${s("textTertiary")};
  flex-shrink: 0;
`;

const GroupActions = styled(Flex)`
  flex-shrink: 0;
`;

const RestoreButton = styled(Button)`
  height: 28px;
  padding: 0 10px;
  font-size: 13px;
`;

const GroupBody = styled.div`
  margin-top: 4px;
  padding-left: 4px;
`;

const EmptyGroupNote = styled.div`
  padding: 10px 28px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const TreeNodeContainer = styled.div<{ $depth: number }>`
  position: relative;
`;

const TreeRow = styled.div`
  display: flex;
  align-items: flex-start;
`;

const TreeControlSlot = styled.div`
  width: 22px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 18px;
`;

const BranchConnector = styled.span`
  width: 10px;
  height: 1px;
  background: ${s("divider")};
  display: block;
`;

const ItemWrapper = styled.div`
  flex: 1;
  min-width: 0;
`;

const ParentPathHint = styled.div`
  font-size: 12px;
  color: ${s("textTertiary")};
  margin-top: 8px;
  margin-bottom: -8px;
  padding-left: 28px;
  display: flex;
  align-items: center;
  gap: 2px;
  ${ellipsis()}
`;

const ChildrenGroup = styled.div`
  margin-left: 11px;
  padding-left: 14px;
  border-left: 1px solid ${s("divider")};
`;

const ToggleButton = styled(NudeButton)`
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: ${s("textSecondary")};
  border-radius: 4px;

  &:${hover} {
    color: ${s("text")};
    background: ${s("sidebarControlHoverBackground")};
  }
`;

const Chevron = styled(CollapsedIcon)<{ $expanded: boolean }>`
  transition: transform 100ms ease;
  transform: ${(props) => (props.$expanded ? "none" : "rotate(-90deg)")};
`;
