import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { useDragFollower, useDragLayer } from "~/components/DragAndDrop";
import useStores from "~/hooks/useStores";
import SidebarLink from "./SidebarLink";

const layerStyles: React.CSSProperties = {
  position: "fixed",
  pointerEvents: "none",
  zIndex: 100,
  left: 0,
  top: 0,
  width: "100%",
  height: "100%",
};

// Keep the ghost beside the pointer so it never covers the drop cursor.
const POINTER_OFFSET_X = 12;
const POINTER_OFFSET_Y = 14;

const DragPlaceholder = () => {
  const { t } = useTranslation();
  const { ui } = useStores();
  const followPointer = useDragFollower(POINTER_OFFSET_X, -POINTER_OFFSET_Y);

  const { item } = useDragLayer((monitor) => ({
    item: monitor.getItem(),
  }));

  if (!item) {
    return null;
  }

  const badgeCount =
    item.badgeCount && item.badgeCount > 1 ? item.badgeCount : undefined;

  return (
    <div style={layerStyles}>
      <GhostWrapper ref={followPointer} style={{ width: ui.sidebarWidth - 24 }}>
        <GhostLink
          icon={item.icon}
          label={
            badgeCount
              ? t("{{ count }} documents", { count: badgeCount })
              : item.title || t("Untitled")
          }
          isDraft={item.isDraft}
          depth={0}
          active
        />
        {badgeCount && <CountBadge>{badgeCount}</CountBadge>}
      </GhostWrapper>
    </div>
  );
};

const GhostWrapper = styled.div`
  position: relative;
`;

const GhostLink = styled(SidebarLink)`
  transition: box-shadow 250ms ease-in-out;
  box-shadow: rgb(0 0 0 / 30%) 0px 4px 15px;
  opacity: 0.95;
`;

const CountBadge = styled.span`
  position: absolute;
  top: -7px;
  inset-inline-end: -7px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: ${s("accent")};
  color: ${s("accentText")};
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  box-shadow: 0 1px 4px rgb(0 0 0 / 30%);
`;

export default DragPlaceholder;
