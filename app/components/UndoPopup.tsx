import { observer } from "mobx-react";
import { CrossIcon, RestoreIcon } from "outline-icons";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styled, { keyframes } from "styled-components";
import { depths, hover, s } from "@shared/styles";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import { KeyboardShortcut } from "~/components/KeyboardShortcut";
import NudeButton from "~/components/NudeButton";
import useStores from "~/hooks/useStores";

/**
 * Checks whether a keyboard event target is an editable text field or inside
 * a modal dialog, where Ctrl+Z / Cmd+Z should perform native editor undo
 * instead of reverting an archive or delete action.
 *
 * @param target the DOM event target.
 * @returns true if the target should handle undo itself.
 */
export function isUndoBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  const tagName = target.tagName.toLowerCase();
  if (tagName === "textarea") {
    return true;
  }

  if (tagName === "input") {
    const type = (target.getAttribute("type") ?? "text").toLowerCase();
    const nonTextTypes = [
      "button",
      "checkbox",
      "radio",
      "submit",
      "reset",
      "file",
    ];
    return !nonTextTypes.includes(type);
  }

  if (
    target.getAttribute("role") === "textbox" ||
    target.closest('[contenteditable="true"]') ||
    target.closest('[role="dialog"], [role="alertdialog"]')
  ) {
    return true;
  }

  return false;
}

/**
 * Checks whether a KeyboardEvent matches the undo hotkey (Ctrl+Z or Cmd+Z).
 *
 * @param event the keyboard event to test.
 * @returns true if Ctrl+Z or Cmd+Z without Shift or Alt was pressed.
 */
export function isUndoHotkeyEvent(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "z"
  );
}

/**
 * Bottom popup displaying a 15-second countdown, Undo button, and Ctrl+Z
 * keyboard shortcut hint to revert the most recent delete or archive action.
 *
 * @returns the floating undo popup element, or null when no action is active.
 */
export const UndoPopup = observer(function UndoPopup_() {
  const { t } = useTranslation();
  const { undo } = useStores();
  const current = undo.current;
  const isUndoing = undo.isUndoing;

  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!current) {
      return;
    }

    setNow(Date.now());
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 100);

    return () => clearInterval(interval);
  }, [current]);

  const handleUndo = useCallback(() => {
    void undo.executeUndo();
  }, [undo]);

  const handleDismiss = useCallback(() => {
    undo.dismiss();
  }, [undo]);

  useEffect(() => {
    if (!current) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isUndoHotkeyEvent(event)) {
        return;
      }

      if (isUndoBlockedTarget(event.target)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void undo.executeUndo();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [current, undo]);

  if (!current) {
    return null;
  }

  const remainingMs = Math.max(0, current.expiresAt - now);
  const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  const progress = Math.max(
    0,
    Math.min(100, (remainingMs / current.durationMs) * 100)
  );

  return (
    <Container role="status" aria-live="polite">
      <Content align="center" gap={12}>
        <Message>{current.message}</Message>
        <Timer
          aria-label={t("{{ count }} seconds remaining", {
            count: remainingSeconds,
          })}
        >
          {remainingSeconds}s
        </Timer>
        <Actions align="center" gap={8}>
          <UndoButton
            type="button"
            onClick={handleUndo}
            disabled={isUndoing}
            icon={<RestoreIcon size={18} />}
          >
            {isUndoing ? `${t("Undoing")}…` : t("Undo")}
          </UndoButton>
          <ShortcutHint aria-label={t("Press Ctrl+Z to undo")}>
            <KeyboardShortcut keys={["meta", "Z"]} />
          </ShortcutHint>
          <CloseButton
            type="button"
            onClick={handleDismiss}
            aria-label={t("Dismiss")}
            disabled={isUndoing}
          >
            <CrossIcon size={18} />
          </CloseButton>
        </Actions>
      </Content>
      <ProgressTrack aria-hidden="true">
        <ProgressBar style={{ width: `${progress}%` }} />
      </ProgressTrack>
    </Container>
  );
});

const slideUp = keyframes`
  from {
    opacity: 0;
    transform: translate(-50%, 16px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
`;

const Container = styled.div`
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: ${depths.toasts};
  max-width: calc(100vw - 32px);
  border-radius: 8px;
  overflow: hidden;
  color: ${s("toastText")};
  background: ${s("toastBackground")};
  border: 1px solid ${s("divider")};
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.16),
    0 2px 6px rgba(0, 0, 0, 0.08);
  animation: ${slideUp} 180ms ease-out;
`;

const Content = styled(Flex)`
  padding: 10px 12px 12px 16px;
  font-size: 14px;
  flex-wrap: wrap;
`;

const Message = styled.span`
  font-weight: 500;
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Timer = styled.span`
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: ${s("textTertiary")};
  min-width: 24px;
  text-align: right;
`;

const Actions = styled(Flex)`
  flex-shrink: 0;
`;

const UndoButton = styled(Button)`
  height: 28px;
  padding: 0 10px;
  font-size: 13px;
`;

const ShortcutHint = styled.span`
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  color: ${s("textTertiary")};
  user-select: none;
`;

const CloseButton = styled(NudeButton)`
  color: ${s("textTertiary")};
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 4px;

  &:${hover} {
    color: ${s("toastText")};
    background: ${s("sidebarControlHoverBackground")};
  }
`;

const ProgressTrack = styled.div`
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: ${s("divider")};
`;

const ProgressBar = styled.div`
  height: 100%;
  background: ${s("accent")};
  transition: width 100ms linear;
`;
