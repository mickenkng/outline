import {
  shouldAutoDeleteDraftOnUnmount,
  shouldSkipDocumentSave,
} from "./useDocumentSave";

describe("shouldAutoDeleteDraftOnUnmount", () => {
  const baseOptions = {
    title: "",
    createdById: "user-1",
    currentUserId: "user-1",
    isDraft: true,
    isActive: true,
    hasEmptyTitle: true,
    isPersistedOnce: true,
  };

  it("does not auto delete drafts with non-empty editor content", () => {
    expect(
      shouldAutoDeleteDraftOnUnmount({
        ...baseOptions,
        isEditorEmpty: false,
      })
    ).toBe(false);
  });

  it("auto deletes drafts that are still empty and untitled", () => {
    expect(
      shouldAutoDeleteDraftOnUnmount({
        ...baseOptions,
        isEditorEmpty: true,
      })
    ).toBe(true);
  });
});

describe("shouldSkipDocumentSave", () => {
  it("skips saving an existing document when nothing changed", () => {
    expect(
      shouldSkipDocumentSave({
        publish: false,
        isNew: false,
        hasContentChanges: false,
        hasMetadataChanges: false,
      })
    ).toBe(true);
  });

  it("does not skip when publishing or creating a new document", () => {
    expect(
      shouldSkipDocumentSave({
        publish: true,
        isNew: false,
        hasContentChanges: false,
        hasMetadataChanges: false,
      })
    ).toBe(false);

    expect(
      shouldSkipDocumentSave({
        publish: false,
        isNew: true,
        hasContentChanges: false,
        hasMetadataChanges: false,
      })
    ).toBe(false);
  });

  it("does not skip when content or metadata changed", () => {
    expect(
      shouldSkipDocumentSave({
        isNew: false,
        hasContentChanges: true,
        hasMetadataChanges: false,
      })
    ).toBe(false);

    expect(
      shouldSkipDocumentSave({
        isNew: false,
        hasContentChanges: false,
        hasMetadataChanges: true,
      })
    ).toBe(false);
  });
});
