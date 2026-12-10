import { isUndoBlockedTarget, isUndoHotkeyEvent } from "./UndoPopup";

describe("UndoPopup keyboard helpers", () => {
  describe("isUndoHotkeyEvent", () => {
    it("matches Ctrl+Z and Cmd+Z", () => {
      expect(
        isUndoHotkeyEvent(
          new KeyboardEvent("keydown", { key: "z", ctrlKey: true })
        )
      ).toBe(true);
      expect(
        isUndoHotkeyEvent(
          new KeyboardEvent("keydown", { key: "Z", metaKey: true })
        )
      ).toBe(true);
    });

    it("ignores Shift+Ctrl+Z, Alt+Ctrl+Z, and unmodified Z", () => {
      expect(
        isUndoHotkeyEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            ctrlKey: true,
            shiftKey: true,
          })
        )
      ).toBe(false);
      expect(
        isUndoHotkeyEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            ctrlKey: true,
            altKey: true,
          })
        )
      ).toBe(false);
      expect(
        isUndoHotkeyEvent(new KeyboardEvent("keydown", { key: "z" }))
      ).toBe(false);
    });
  });

  describe("isUndoBlockedTarget", () => {
    it("blocks text inputs, textareas, contenteditable elements, and dialogs", () => {
      const textInput = document.createElement("input");
      textInput.type = "text";
      expect(isUndoBlockedTarget(textInput)).toBe(true);

      const textarea = document.createElement("textarea");
      expect(isUndoBlockedTarget(textarea)).toBe(true);

      const editor = document.createElement("div");
      editor.setAttribute("contenteditable", "true");
      const paragraph = document.createElement("p");
      editor.appendChild(paragraph);
      expect(isUndoBlockedTarget(paragraph)).toBe(true);

      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      const dialogBtn = document.createElement("button");
      dialog.appendChild(dialogBtn);
      expect(isUndoBlockedTarget(dialogBtn)).toBe(true);
    });

    it("allows buttons, checkboxes, and regular elements outside dialogs", () => {
      const button = document.createElement("button");
      expect(isUndoBlockedTarget(button)).toBe(false);

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      expect(isUndoBlockedTarget(checkbox)).toBe(false);

      const div = document.createElement("div");
      expect(isUndoBlockedTarget(div)).toBe(false);
      expect(isUndoBlockedTarget(null)).toBe(false);
    });
  });
});
