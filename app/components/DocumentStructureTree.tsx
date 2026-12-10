import { useTranslation } from "react-i18next";
import styled, { useTheme } from "styled-components";
import Icon from "@shared/components/Icon";
import { ellipsis, s } from "@shared/styles";
import type { NavigationNode } from "@shared/types";
import { DocumentIcon } from "~/components/Icons/DocumentIcon";
import { countNavigationNodes } from "~/utils/documentTree";

interface Props {
  /** Root navigation nodes to render recursively. */
  nodes: NavigationNode[];
  /** Optional heading label displayed above the tree box. */
  label?: string;
}

/**
 * Displays a scrollable, indented hierarchical tree of documents inside
 * confirmation dialogs so users can see every root and nested document
 * affected by a delete or archive action.
 *
 * @param props the navigation nodes and optional section label.
 * @returns the rendered tree element, or null when no nodes are provided.
 */
export function DocumentStructureTree({ nodes, label }: Props) {
  const { t } = useTranslation();

  if (!nodes.length) {
    return null;
  }

  const totalCount = countNavigationNodes(nodes);

  return (
    <Wrapper>
      <Header>
        <HeaderLabel>{label ?? t("Affected documents")}</HeaderLabel>
        <Count>
          {t("{{ count }} document", {
            count: totalCount,
          })}
        </Count>
      </Header>
      <TreeContainer role="tree" aria-label={label ?? t("Affected documents")}>
        <TreeBranch nodes={nodes} depth={0} />
      </TreeContainer>
    </Wrapper>
  );
}

interface BranchProps {
  nodes: NavigationNode[];
  depth: number;
}

function TreeBranch({ nodes, depth }: BranchProps) {
  const { t } = useTranslation();
  const theme = useTheme();

  return (
    <List role={depth === 0 ? undefined : "group"} $depth={depth}>
      {nodes.map((node) => {
        const title = node.title || t("Untitled");
        const hasChildren = !!node.children?.length;

        return (
          <Item
            key={node.id}
            role="treeitem"
            aria-expanded={hasChildren ? true : undefined}
            aria-level={depth + 1}
          >
            <Row $isRoot={depth === 0}>
              <IconSlot>
                {node.icon ? (
                  <Icon
                    value={node.icon}
                    color={node.color}
                    initial={title.charAt(0).toUpperCase()}
                    size={16}
                  />
                ) : (
                  <DocumentIcon size={16} color={theme.textSecondary} />
                )}
              </IconSlot>
              <Title title={title}>{title}</Title>
            </Row>
            {hasChildren && (
              <TreeBranch nodes={node.children} depth={depth + 1} />
            )}
          </Item>
        );
      })}
    </List>
  );
}

const Wrapper = styled.div`
  margin-bottom: 16px;
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 13px;
  color: ${s("textSecondary")};
`;

const HeaderLabel = styled.span`
  font-weight: 500;
`;

const Count = styled.span`
  font-size: 12px;
  color: ${s("textTertiary")};
`;

const TreeContainer = styled.div`
  max-height: 220px;
  overflow-y: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};
`;

const List = styled.ul<{ $depth: number }>`
  list-style: none;
  margin: 0;
  padding: 0;
  margin-left: ${(props) => (props.$depth > 0 ? "14px" : "0")};
  padding-left: ${(props) => (props.$depth > 0 ? "10px" : "0")};
  border-left: ${(props) =>
    props.$depth > 0 ? `1px solid ${props.theme.divider}` : "none"};
`;

const Item = styled.li`
  margin: 0;
  padding: 0;
`;

const Row = styled.div<{ $isRoot: boolean }>`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 0;
  font-size: 14px;
  line-height: 1.4;
  color: ${s("text")};
  font-weight: ${(props) => (props.$isRoot ? 500 : 400)};
`;

const IconSlot = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
`;

const Title = styled.span`
  ${ellipsis()}
  min-width: 0;
`;
