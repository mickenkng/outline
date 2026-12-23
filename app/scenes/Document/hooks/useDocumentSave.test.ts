import type { ProsemirrorData } from "@shared/types";
import { doc, p } from "@shared/test/editor";
import {
  createEditSessionSnapshot,
  hasEditSessionChanges,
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

describe("edit session snapshot and discard change detection", () => {
  const baseData: ProsemirrorData = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "Original content" }],
      },
    ],
  };

  it("deep-clones document data when capturing a snapshot without a live editor", () => {
    const mutableData: ProsemirrorData = JSON.parse(JSON.stringify(baseData));
    const snapshot = createEditSessionSnapshot({
      data: mutableData,
      tasks: { completed: 1, total: 2 },
      title: "Original title",
      icon: "book",
      color: "#112233",
      fullWidth: false,
      templateId: undefined,
    });

    mutableData.content = [];

    expect(snapshot.data).toEqual(baseData);
    expect(snapshot.tasks).toEqual({ completed: 1, total: 2 });
    expect(snapshot.title).toBe("Original title");
    expect(snapshot.icon).toBe("book");
    expect(snapshot.color).toBe("#112233");
    expect(snapshot.fullWidth).toBe(false);
  });

  it("captures content from a live ProseMirror doc when available", () => {
    const liveDoc = doc([p("Live editor content")]);
    const snapshot = createEditSessionSnapshot(
      {
        data: baseData,
        tasks: { completed: 0, total: 0 },
        title: "Title",
        icon: undefined,
        color: undefined,
        fullWidth: true,
        templateId: "tpl-1",
      },
      liveDoc
    );

    expect(snapshot.data).toEqual(JSON.parse(JSON.stringify(liveDoc.toJSON())));
    expect(snapshot.fullWidth).toBe(true);
    expect(snapshot.templateId).toBe("tpl-1");
  });

  it("returns false when snapshot is null or matches current state", () => {
    const snapshot = createEditSessionSnapshot({
      data: baseData,
      tasks: { completed: 0, total: 0 },
      title: "Title",
      icon: undefined,
      color: undefined,
      fullWidth: false,
      templateId: undefined,
    });

    expect(
      hasEditSessionChanges(null, {
        data: baseData,
        title: "Title",
        icon: null,
        color: null,
        fullWidth: false,
        templateId: undefined,
      })
    ).toBe(false);

    expect(
      hasEditSessionChanges(snapshot, {
        data: JSON.parse(JSON.stringify(baseData)),
        title: "Title",
        icon: null,
        color: null,
        fullWidth: false,
        templateId: undefined,
      })
    ).toBe(false);
  });

  it("detects content and metadata changes relative to the session snapshot", () => {
    const snapshot = createEditSessionSnapshot({
      data: baseData,
      tasks: { completed: 0, total: 0 },
      title: "Title",
      icon: "book",
      color: "#112233",
      fullWidth: false,
      templateId: undefined,
    });

    const baseCurrent = {
      data: baseData,
      title: "Title",
      icon: "book",
      color: "#112233",
      fullWidth: false,
      templateId: undefined,
    };

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        data: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Edited content" }],
            },
          ],
        },
      })
    ).toBe(true);

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        title: "Edited title",
      })
    ).toBe(true);

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        icon: "star",
      })
    ).toBe(true);

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        color: "#445566",
      })
    ).toBe(true);

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        fullWidth: true,
      })
    ).toBe(true);

    expect(
      hasEditSessionChanges(snapshot, {
        ...baseCurrent,
        templateId: "tpl-2",
      })
    ).toBe(true);
  });
});
