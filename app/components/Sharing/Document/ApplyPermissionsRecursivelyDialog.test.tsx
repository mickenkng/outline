import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "styled-components";
import { light } from "@shared/styles/theme";
import { ActionContext } from "~/hooks/useActionContext";
import type Document from "~/models/Document";
import type DialogsStore from "~/stores/DialogsStore";
import type { ActionContext as ActionContextType } from "~/types";
import {
  ApplyPermissionsRecursivelyDialog,
  hasNestedDocuments,
  promptRecursivePermissions,
} from "./ApplyPermissionsRecursivelyDialog";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const createMockDocument = (childCount: number): Document =>
  ({
    id: "doc-1",
    children: Array.from({ length: childCount }, (_, index) => ({
      id: `child-${index}`,
      title: `Child ${index}`,
      children: [],
    })),
    childDocuments: [],
  }) as unknown as Document;

function renderIntoContainer(element: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  act(() => {
    root.render(
      <ThemeProvider theme={light}>
        <ActionContext.Provider value={{} as ActionContextType}>
          {element}
        </ActionContext.Provider>
      </ThemeProvider>
    );
  });

  const findButton = (label: string): HTMLButtonElement => {
    const button = Array.from(container.querySelectorAll("button")).find((el) =>
      el.textContent?.includes(label)
    );
    if (!button) {
      throw new Error(`Button "${label}" not found`);
    }
    return button;
  };

  const unmount = () => {
    act(() => {
      root.unmount();
    });
    container.remove();
  };

  return { container, findButton, unmount };
}

describe("ApplyPermissionsRecursivelyDialog", () => {
  it("detects nested documents from children or childDocuments", () => {
    expect(hasNestedDocuments(createMockDocument(0))).toBe(false);
    expect(hasNestedDocuments(createMockDocument(2))).toBe(true);
  });

  it("resolves false without opening a modal when the document has no nested documents", async () => {
    const openModal = vi.fn();
    const closeModal = vi.fn();
    const dialogs = { openModal, closeModal } as unknown as DialogsStore;

    const result = await promptRecursivePermissions(dialogs, {
      document: createMockDocument(0),
      title: "Apply permissions?",
      description: "Choose scope",
    });

    expect(result).toBe(false);
    expect(openModal).not.toHaveBeenCalled();
  });

  it("renders both scope buttons and invokes onSelect with the chosen scope", () => {
    const onSelect = vi.fn();
    const view = renderIntoContainer(
      <ApplyPermissionsRecursivelyDialog
        description="Apply to nested documents?"
        onSelect={onSelect}
      />
    );

    act(() => {
      view.findButton("This document only").click();
    });
    expect(onSelect).toHaveBeenLastCalledWith(false);

    act(() => {
      view.findButton("Apply to nested documents").click();
    });
    expect(onSelect).toHaveBeenLastCalledWith(true);

    view.unmount();
  });

  it("opens a modal and resolves according to user choice or cancellation", async () => {
    let capturedModal:
      | {
          id?: string;
          content: React.ReactNode;
          onClose?: () => void;
        }
      | undefined;

    const openModal = vi.fn((definition) => {
      capturedModal = definition;
    });
    const closeModal = vi.fn();
    const dialogs = { openModal, closeModal } as unknown as DialogsStore;

    // Choosing "Apply to nested documents" resolves true.
    const recursivePromise = promptRecursivePermissions(dialogs, {
      document: createMockDocument(1),
      title: "Apply permissions?",
      description: "Choose scope",
    });
    expect(capturedModal).toBeDefined();
    const view1 = renderIntoContainer(capturedModal!.content);
    act(() => {
      view1.findButton("Apply to nested documents").click();
    });
    expect(await recursivePromise).toBe(true);
    expect(closeModal).toHaveBeenCalledWith(capturedModal!.id);
    view1.unmount();

    // Choosing "This document only" resolves false.
    const singlePromise = promptRecursivePermissions(dialogs, {
      document: createMockDocument(1),
      title: "Apply permissions?",
      description: "Choose scope",
    });
    const view2 = renderIntoContainer(capturedModal!.content);
    act(() => {
      view2.findButton("This document only").click();
    });
    expect(await singlePromise).toBe(false);
    view2.unmount();

    // Dismissing the modal resolves null.
    const cancelledPromise = promptRecursivePermissions(dialogs, {
      document: createMockDocument(1),
      title: "Apply permissions?",
      description: "Choose scope",
    });
    capturedModal!.onClose?.();
    expect(await cancelledPromise).toBeNull();
  });
});
