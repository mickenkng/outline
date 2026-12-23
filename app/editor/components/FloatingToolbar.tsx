import { transparentize } from "polished";
import { NodeSelection } from "prosemirror-state";
import { selectedRect } from "prosemirror-tables";
import * as React from "react";
import styled, { css, keyframes } from "styled-components";
import { isCode } from "@shared/editor/lib/isCode";
import { findParentNode } from "@shared/editor/queries/findParentNode";
import { EditorStyleHelper } from "@shared/editor/styles/EditorStyleHelper";
import { depths, hairline, s } from "@shared/styles";
import { HEADER_HEIGHT } from "~/components/Header";
import { Portal } from "~/components/Portal";
import useEventListener from "~/hooks/useEventListener";
import useKeyboardStickyOffset from "~/hooks/useKeyboardStickyOffset";
import useMobile from "~/hooks/useMobile";
import Logger from "~/utils/Logger";
import { useEditor } from "./EditorContext";
import {
  getColumnBounds,
  getColumnIndex,
  getRowBounds,
  getRowIndex,
  isTableSelected,
} from "@shared/editor/queries/table";

type Props = {
  align?: "start" | "end" | "center";
  active?: boolean;
  children: React.ReactNode;
  width?: number;
  ref: React.RefObject<HTMLDivElement | null>;
};

const defaultPosition = {
  left: -10000,
  top: 0,
  offset: 0,
  maxWidth: 1000,
  blockSelection: false,
  visible: false,
};

interface HorizontalPositionInput {
  selectionLeft: number;
  selectionRight: number;
  align: NonNullable<Props["align"]>;
  menuWidth: number;
  offsetParentLeft: number;
  offsetParentWidth: number;
  viewportWidth: number;
  contentLeft?: number;
  contentRight?: number;
  margin?: number;
}

interface HorizontalPositionResult {
  left: number;
  offset: number;
  maxWidth: number;
}

/**
 * Computes the clamped horizontal position, arrow offset, and max width for a
 * floating toolbar so it stays within the visible editor content area (clear of
 * sidebars and browser edges) while keeping its arrow aimed at the selection.
 *
 * @param input geometry inputs in viewport coordinates.
 * @returns the offsetParent-relative left, arrow offset, and max width in pixels.
 */
export function computeFloatingToolbarHorizontalPosition(
  input: HorizontalPositionInput
): HorizontalPositionResult {
  const {
    selectionLeft,
    selectionRight,
    align,
    menuWidth,
    offsetParentLeft,
    offsetParentWidth,
    viewportWidth,
    contentLeft,
    contentRight,
    margin = 12,
  } = input;

  const centerOfSelection =
    selectionLeft + Math.abs(selectionRight - selectionLeft) / 2;

  const minViewportLeft = Math.max(offsetParentLeft, contentLeft ?? 0, 0);
  const maxViewportRight = Math.min(
    offsetParentLeft + offsetParentWidth,
    contentRight ?? viewportWidth,
    viewportWidth
  );
  const availableWidth = Math.max(0, maxViewportRight - minViewportLeft);
  const maxWidth = Math.max(0, availableWidth - margin * 2);
  const effectiveMenuWidth = Math.min(menuWidth, maxWidth);

  const minLeft = minViewportLeft + margin;
  const maxLeft = Math.max(
    minLeft,
    maxViewportRight - effectiveMenuWidth - margin
  );

  const desiredLeft =
    align === "center"
      ? centerOfSelection - effectiveMenuWidth / 2
      : align === "start"
        ? selectionLeft
        : selectionRight;

  const left = Math.min(maxLeft, Math.max(minLeft, desiredLeft));

  const rawOffset = left - (centerOfSelection - effectiveMenuWidth / 2);
  const maxArrowOffset = Math.max(0, effectiveMenuWidth / 2 - 16);
  const offset = Math.max(-maxArrowOffset, Math.min(maxArrowOffset, rawOffset));

  return {
    left: Math.max(margin, Math.round(left - offsetParentLeft)),
    offset: Math.round(offset),
    maxWidth: Math.round(maxWidth),
  };
}

function usePosition({
  menuRef,
  active,
  align = "center",
}: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  active?: boolean;
  align?: Props["align"];
}) {
  const { view } = useEditor();
  const { selection } = view.state;
  const [menuWidth, setMenuWidth] = React.useState(0);
  const [, setLayoutTick] = React.useState(0);
  const menuHeight = 36;

  // Measure the menu width after DOM updates to ensure accurate positioning.
  // Runs after every render by design, the width comparison prevents a loop.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  React.useLayoutEffect(() => {
    if (menuRef.current) {
      const width = menuRef.current.offsetWidth;
      if (width !== menuWidth) {
        setMenuWidth(width);
      }
    }
  });

  // Reposition dynamically when the browser window or sidebars resize while
  // the toolbar is visible.
  React.useEffect(() => {
    if (!active) {
      return;
    }

    const handleResize = () => {
      setLayoutTick((tick) => tick + 1);
    };

    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(handleResize);
      const mainElement = view.dom.closest('[role="main"]');
      if (mainElement) {
        observer.observe(mainElement);
      }
      observer.observe(view.dom);
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
    };
  }, [active, view]);

  // Measuring the selection forces a layout, so skip it while hidden.
  if (!active || !menuRef.current) {
    return defaultPosition;
  }

  // based on the start and end of the selection calculate the position at
  // the center top
  let fromPos;
  let toPos;
  try {
    fromPos = view.coordsAtPos(selection.from);
    toPos = view.coordsAtPos(selection.to, -1);
  } catch (err) {
    Logger.warn("Unable to calculate selection position", { err });
    return defaultPosition;
  }

  // ensure that start < end for the menu to be positioned correctly
  const selectionBounds = {
    top: Math.min(fromPos.top, toPos.top),
    bottom: Math.max(fromPos.bottom, toPos.bottom),
    left: Math.min(fromPos.left, toPos.left),
    right: Math.max(fromPos.right, toPos.right),
  };

  const offsetParent = menuRef.current?.offsetParent
    ? menuRef.current.offsetParent.getBoundingClientRect()
    : ({
        width: window.innerWidth,
        height: window.innerHeight,
        top: 0,
        left: 0,
      } as DOMRect);

  // position at the top right of code blocks
  const isCodeNodeSelection =
    selection instanceof NodeSelection && isCode(selection.node);
  const codeBlock = isCodeNodeSelection
    ? { pos: selection.from, node: selection.node }
    : findParentNode(isCode)(view.state.selection);
  const noticeBlock = findParentNode(
    (node) => node.type.name === "container_notice"
  )(view.state.selection);

  if (
    (codeBlock || noticeBlock) &&
    (view.state.selection.empty || isCodeNodeSelection)
  ) {
    const position = codeBlock
      ? codeBlock.pos
      : noticeBlock
        ? noticeBlock.pos
        : null;

    if (position !== null) {
      const element = view.nodeDOM(position);
      const bounds = (element as HTMLElement).getBoundingClientRect();
      selectionBounds.top = bounds.top + menuHeight;
      selectionBounds.left = bounds.right;
      selectionBounds.right = bounds.right;
    }
  }

  // tables are an oddity, and need their own positioning logic
  const colIndex = getColumnIndex(view.state);
  const rowIndex = getRowIndex(view.state);

  if (isTableSelected(view.state)) {
    const rect = selectedRect(view.state);
    const table = view.domAtPos(rect.tableStart);
    const bounds = (table.node as HTMLElement).getBoundingClientRect();
    selectionBounds.top = bounds.top - 16;
    selectionBounds.left = bounds.left - 10;
    selectionBounds.right = bounds.left - 10;
  } else if (colIndex !== undefined) {
    const bounds = getColumnBounds(view, colIndex);
    if (bounds) {
      selectionBounds.top = bounds.top - 16;
      selectionBounds.left = bounds.left;
      selectionBounds.right = bounds.right;
    }
  } else if (rowIndex !== undefined) {
    const bounds = getRowBounds(view, rowIndex);
    if (bounds) {
      selectionBounds.top = bounds.top;
      selectionBounds.left = bounds.left - 10;
      selectionBounds.right = bounds.left - 10;
    }
  }

  const isImageSelection =
    selection instanceof NodeSelection && selection.node?.type.name === "image";

  // Images are wrapped which impacts positioning - measure the image itself so
  // the toolbar centers over it and clamps dynamically within the visible area.
  if (isImageSelection) {
    const element = view.nodeDOM(selection.from);
    const imageElement =
      element instanceof HTMLElement
        ? (element.getElementsByClassName(EditorStyleHelper.imageHandle)[0] ??
          element.getElementsByClassName(EditorStyleHelper.imageWrapper)[0])
        : undefined;
    if (imageElement) {
      const bounds = imageElement.getBoundingClientRect();
      if (bounds.width > 0 && bounds.height > 0) {
        selectionBounds.top = bounds.top;
        selectionBounds.bottom = bounds.bottom;
        selectionBounds.left = bounds.left;
        selectionBounds.right = bounds.right;
      }
    }
  }

  const mainRect = view.dom.closest('[role="main"]')?.getBoundingClientRect();
  const margin = 12;
  const horizontal = computeFloatingToolbarHorizontalPosition({
    selectionLeft: selectionBounds.left,
    selectionRight: selectionBounds.right,
    align,
    menuWidth,
    offsetParentLeft: offsetParent.left,
    offsetParentWidth: offsetParent.width,
    viewportWidth: window.innerWidth,
    contentLeft: mainRect?.left,
    contentRight: mainRect?.right,
    margin,
  });

  const top = Math.max(
    HEADER_HEIGHT,
    Math.min(
      window.innerHeight - menuHeight - margin,
      Math.max(margin, selectionBounds.top - menuHeight)
    )
  );

  return {
    left: horizontal.left,
    top: Math.round(top - offsetParent.top),
    offset: horizontal.offset,
    maxWidth: horizontal.maxWidth,
    blockSelection: !!(
      codeBlock ||
      colIndex !== undefined ||
      rowIndex !== undefined ||
      noticeBlock
    ),
    visible: true,
  };
}

function FloatingToolbar({ ref: menuRef, ...props }: Props) {
  const [isSelectingText, setSelectingText] = React.useState(false);
  const raisedClickAt = React.useRef(0);

  let position = usePosition({
    menuRef,
    active: props.active,
    align: props.align,
  });

  if (isSelectingText) {
    position = defaultPosition;
  }

  useEventListener("mouseup", () => {
    setSelectingText(false);
  });

  useEventListener("mousedown", () => {
    if (!props.active) {
      setSelectingText(true);
    }
  });

  const isMobile = useMobile();
  const isMobileToolbarVisible = isMobile && !!props.active && !!props.children;

  // Keep the mobile toolbar glued to the top of the on-screen keyboard. The
  // hook tracks the visual viewport directly — see its implementation for the
  // iOS specifics.
  useKeyboardStickyOffset(menuRef, isMobileToolbarVisible);

  // Tapping the bar must not move focus out of the editor, that would dismiss
  // the on-screen keyboard and take the bar down with it. Mousedown is the
  // event that assigns focus, and a tap dispatches it only after pointerup.
  const handleMouseDown = (event: React.MouseEvent) => {
    if (
      event.target instanceof Element &&
      !event.target.closest("input, textarea, [contenteditable='true']")
    ) {
      event.preventDefault();
    }
  };

  // Canceling that mousedown cancels the tap's click with it, so the click is
  // raised here instead, from the pointerup that comes before both.
  const handlePointerUp = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse") {
      return;
    }

    const button =
      event.target instanceof Element ? event.target.closest("button") : null;
    if (button) {
      raisedClickAt.current = event.timeStamp;
      button.click();
    }
  };

  // A browser that delivers the tap's click anyway must not act twice.
  const handleClickCapture = (event: React.MouseEvent) => {
    if (event.isTrusted && event.timeStamp - raisedClickAt.current < 500) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  if (isMobile) {
    if (isMobileToolbarVisible) {
      // Vertical position (above the keyboard) is owned entirely by
      // useKeyboardStickyOffset, which writes the transform directly.
      return (
        <Portal toBody>
          <MobileWrapper
            ref={menuRef}
            onMouseDown={handleMouseDown}
            onPointerUp={handlePointerUp}
            onClickCapture={handleClickCapture}
          >
            <MobileBackground>{props.children}</MobileBackground>
          </MobileWrapper>
        </Portal>
      );
    }

    return null;
  }

  return (
    <Portal>
      <Wrapper
        active={props.active && position.visible}
        arrow={!!props.children && !position.blockSelection}
        ref={menuRef}
        $offset={position.offset}
        style={{
          minWidth: props.width,
          maxWidth: `${position.maxWidth}px`,
          top: `${position.top}px`,
          left: `${position.left}px`,
        }}
      >
        {props.children && (
          <Background align={props.align}>{props.children}</Background>
        )}
      </Wrapper>
    </Portal>
  );
}

type WrapperProps = {
  active?: boolean;
  arrow?: boolean;
  $offset: number;
};

const arrow = (props: WrapperProps) =>
  props.arrow
    ? css`
        &::after {
          content: "";
          display: block;
          width: 24px;
          height: 24px;
          transform: translateX(-50%) rotate(45deg);
          background: ${s("menuBackground")};
          border-radius: 3px;
          z-index: 0;
          position: absolute;
          bottom: -2px;
          left: calc(50% - ${props.$offset || 0}px);
          pointer-events: none;

          // clip to show only the bottom right corner
          clip-path: polygon(100% 50%, 100% 100%, 50% 100%);
        }
      `
    : "";

const MobileWrapper = styled.div`
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  width: 100vw;
  box-sizing: border-box;
  padding: 0 16px 4px;
  z-index: ${depths.editorToolbar};
  will-change: transform;

  @media print {
    display: none;
  }
`;

// A rounded bar floating clear of the edges of the screen, with the buttons
// inside clipped to its corners as they scroll.
const MobileBackground = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 4px;
  min-height: 48px;
  overflow: hidden;
  background-color: ${s("menuBackground")};
  box-shadow: ${s("menuShadow")};
  border-radius: 24px;
  ${(props) => hairline(props.theme.divider)}

  // The frosted glass of the iOS accessory bars.
  @supports (backdrop-filter: blur(20px)) or
    (-webkit-backdrop-filter: blur(20px)) {
    backdrop-filter: blur(20px) saturate(180%);
    background-color: ${(props) =>
      transparentize(0.2, props.theme.menuBackground)};
  }
`;

const Background = styled.div<{ align: Props["align"] }>`
  position: relative;
  background-color: ${s("menuBackground")};
  box-shadow: ${s("menuShadow")};
  border-radius: 4px;
  height: 36px;
  max-width: 100%;

  ${(props) =>
    props.align === "start" &&
    `
    position: absolute;
    left: 0;
    bottom: 0;
  `}

  ${(props) =>
    props.align === "end" &&
    `
    position: absolute;
    right: 0;
    bottom: 0;
  `}
`;

// pointer-events is a discrete property and cannot be transitioned, so a
// delayed animation is used to re-enable interaction once the open animation
// has finished
const enableInteraction = keyframes`
  to {
    pointer-events: auto;
  }
`;

const Wrapper = styled.div<WrapperProps>`
  will-change: opacity, transform;
  position: absolute;
  z-index: ${depths.editorToolbar};
  opacity: 0;
  transform: scale(0.95);
  transition:
    opacity 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275),
    transform 150ms cubic-bezier(0.175, 0.885, 0.32, 1.275);
  transition-delay: 150ms;
  line-height: 0;
  box-sizing: border-box;
  pointer-events: none;
  white-space: nowrap;

  ${arrow}

  * {
    box-sizing: border-box;
  }

  & button,
  & a,
  & input {
    pointer-events: none;
  }

  ${({ active }) =>
    active &&
    css`
      transform: translateY(-6px) scale(1);
      opacity: 1;

      & button,
      & a,
      & input {
        animation: ${enableInteraction} 0s 300ms forwards;
      }
    `};

  @media print {
    display: none;
  }
`;

export default FloatingToolbar;
