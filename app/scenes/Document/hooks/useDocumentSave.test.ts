import { AllSelection, EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  prosemirrorToYXmlFragment,
  ySyncPlugin,
  yUndoPlugin,
  yUndoPluginKey,
} from "y-prosemirror";
import * as Y from "yjs";
import { toggleMark } from "@shared/editor/commands/toggleMark";
import { imageRowPlugin } from "@shared/editor/plugins/ImageRowPlugin";
import type { ProsemirrorData } from "@shared/types";
import { doc, p, schema } from "@shared/test/editor";
import {
  createEditSessionSnapshot,
  getDirtyMetadataRevertPatch,
  hasCollaborativeBodyChanges,
  hasEditSessionChanges,
  revertCollaborativeSessionBody,
  shouldAutoDeleteDraftOnUnmount,
  shouldSkipDocumentSave,
  type EditableMetadataKey,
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

describe("getDirtyMetadataRevertPatch", () => {
  const snapshot = createEditSessionSnapshot({
    data: { type: "doc", content: [] },
    tasks: { completed: 0, total: 0 },
    title: "Original title",
    icon: "book",
    color: "#112233",
    fullWidth: false,
    templateId: undefined,
  });

  it("ignores metadata changed remotely when not in dirtyKeys", () => {
    const patch = getDirtyMetadataRevertPatch(
      snapshot,
      {
        title: "Remote title",
        icon: "star",
        color: "#998877",
        fullWidth: true,
        templateId: "tpl-remote",
      },
      new Set<EditableMetadataKey>()
    );

    expect(patch).toEqual({});
  });

  it("returns only locally dirtied keys that still differ from the snapshot", () => {
    const patch = getDirtyMetadataRevertPatch(
      snapshot,
      {
        title: "Local title",
        icon: "book",
        color: "#998877",
        fullWidth: true,
        templateId: undefined,
      },
      new Set<EditableMetadataKey>(["title", "icon"])
    );

    expect(patch).toEqual({ title: "Original title" });
  });
});

describe("CRDT-safe collaborative session discard", () => {
  const createSyncedCollaborativeViews = () => {
    const initialDoc = doc([p("First paragraph"), p("Second paragraph")]);

    const localYdoc = new Y.Doc();
    const localFragment = localYdoc.getXmlFragment("default");
    prosemirrorToYXmlFragment(initialDoc, localFragment);

    const remoteYdoc = new Y.Doc();
    Y.applyUpdate(remoteYdoc, Y.encodeStateAsUpdate(localYdoc));
    const remoteFragment = remoteYdoc.getXmlFragment("default");

    // Bidirectional live sync between local and remote peers.
    localYdoc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote-sync") {
        Y.applyUpdate(remoteYdoc, update, "remote-sync");
      }
    });
    remoteYdoc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote-sync") {
        Y.applyUpdate(localYdoc, update, "remote-sync");
      }
    });

    const localHost = document.createElement("div");
    const remoteHost = document.createElement("div");
    document.body.appendChild(localHost);
    document.body.appendChild(remoteHost);

    const localView = new EditorView(localHost, {
      state: EditorState.create({
        schema,
        plugins: [ySyncPlugin(localFragment), yUndoPlugin()],
      }),
    });

    const remoteView = new EditorView(remoteHost, {
      state: EditorState.create({
        schema,
        plugins: [ySyncPlugin(remoteFragment), yUndoPlugin()],
      }),
    });

    return {
      localView,
      remoteView,
      cleanup: () => {
        localView.destroy();
        remoteView.destroy();
        localHost.remove();
        remoteHost.remove();
        localYdoc.destroy();
        remoteYdoc.destroy();
      },
    };
  };

  it("reports no local changes to discard when only a remote collaborator edited", () => {
    const { localView, remoteView, cleanup } = createSyncedCollaborativeViews();
    try {
      // Remote peer appends text to the second paragraph.
      const remoteEndPos = remoteView.state.doc.content.size - 1;
      remoteView.dispatch(
        remoteView.state.tr.insertText(" (remote)", remoteEndPos)
      );

      expect(
        localView.state.doc.textBetween(
          0,
          localView.state.doc.content.size,
          "\n"
        )
      ).toBe("First paragraph\nSecond paragraph (remote)");
      expect(hasCollaborativeBodyChanges(localView)).toBe(false);

      expect(revertCollaborativeSessionBody(localView)).toBe(true);
      expect(
        localView.state.doc.textBetween(
          0,
          localView.state.doc.content.size,
          "\n"
        )
      ).toBe("First paragraph\nSecond paragraph (remote)");
    } finally {
      cleanup();
    }
  });

  it("reverts only local edits while preserving concurrent remote edits and clearing redo", () => {
    const { localView, remoteView, cleanup } = createSyncedCollaborativeViews();
    try {
      const undoManager = yUndoPluginKey.getState(localView.state)?.undoManager;
      expect(undoManager).toBeDefined();

      // Local peer makes two separate edits in paragraph 1.
      localView.dispatch(localView.state.tr.insertText(" (local 1)", 16));
      undoManager?.stopCapturing();
      localView.dispatch(localView.state.tr.insertText(" (local 2)", 26));

      // Remote peer concurrently edits paragraph 2.
      const remoteEndPos = remoteView.state.doc.content.size - 1;
      remoteView.dispatch(
        remoteView.state.tr.insertText(" (remote)", remoteEndPos)
      );

      expect(hasCollaborativeBodyChanges(localView)).toBe(true);
      expect(
        localView.state.doc.textBetween(
          0,
          localView.state.doc.content.size,
          "\n"
        )
      ).toBe("First paragraph (local 1) (local 2)\nSecond paragraph (remote)");

      // Local peer clicks Discard -> only local edits are rolled back.
      expect(revertCollaborativeSessionBody(localView)).toBe(true);

      const expectedAfterDiscard = "First paragraph\nSecond paragraph (remote)";
      expect(
        localView.state.doc.textBetween(
          0,
          localView.state.doc.content.size,
          "\n"
        )
      ).toBe(expectedAfterDiscard);
      expect(
        remoteView.state.doc.textBetween(
          0,
          remoteView.state.doc.content.size,
          "\n"
        )
      ).toBe(expectedAfterDiscard);
      expect(hasCollaborativeBodyChanges(localView)).toBe(false);
      expect(undoManager?.undoStack.length).toBe(0);
      expect(undoManager?.redoStack.length).toBe(0);
    } finally {
      cleanup();
    }
  });

  it("reverts text_color applied over AllSelection while leaving images unmarked and un-enlarged", () => {
    const imgA = schema.nodes.image.create({
      src: "/a.png",
      width: 200,
      height: 100,
    });
    const imgB = schema.nodes.image.create({
      src: "/b.png",
      width: 200,
      height: 100,
    });
    const initialDoc = doc([
      p("Header text"),
      schema.nodes.paragraph.create(null, [imgA, imgB]),
      p("Footer text"),
    ]);

    const ydoc = new Y.Doc();
    const fragment = ydoc.getXmlFragment("default");
    prosemirrorToYXmlFragment(initialDoc, fragment);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView(host, {
      state: EditorState.create({
        schema,
        plugins: [ySyncPlugin(fragment), yUndoPlugin(), imageRowPlugin()],
      }),
    });

    try {
      view.dispatch(
        view.state.tr.setSelection(new AllSelection(view.state.doc))
      );
      toggleMark(schema.marks.text_color, { color: "red" })(
        view.state,
        view.dispatch
      );

      expect(view.state.doc.child(0).firstChild?.marks[0]?.attrs.color).toBe(
        "red"
      );
      expect(view.state.doc.child(2).firstChild?.marks[0]?.attrs.color).toBe(
        "red"
      );
      expect(view.state.doc.child(1).child(0).marks).toEqual([]);
      expect(view.state.doc.child(1).child(1).marks).toEqual([]);
      expect(view.state.doc.child(1).child(0).attrs.width).toBe(200);
      expect(view.state.doc.child(1).child(1).attrs.width).toBe(200);
      expect(hasCollaborativeBodyChanges(view)).toBe(true);

      // Discard (Yjs undo) reverts all text color cleanly and leaves images intact.
      expect(revertCollaborativeSessionBody(view)).toBe(true);
      expect(view.state.doc.child(0).firstChild?.marks).toEqual([]);
      expect(view.state.doc.child(2).firstChild?.marks).toEqual([]);
      expect(view.state.doc.child(1).child(0).marks).toEqual([]);
      expect(view.state.doc.child(1).child(1).marks).toEqual([]);
      expect(view.state.doc.child(1).child(0).attrs.width).toBe(200);
      expect(view.state.doc.child(1).child(1).attrs.width).toBe(200);
    } finally {
      view.destroy();
      host.remove();
      ydoc.destroy();
    }
  });

  it("returns null/false on non-collaborative editors so snapshot fallback applies", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView(host, {
      state: EditorState.create({
        doc: doc([p("Plain editor")]),
      }),
    });

    try {
      expect(hasCollaborativeBodyChanges(view)).toBeNull();
      expect(revertCollaborativeSessionBody(view)).toBe(false);
    } finally {
      view.destroy();
      host.remove();
    }
  });
});
