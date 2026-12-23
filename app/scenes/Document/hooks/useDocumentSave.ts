import { cloneDeep, debounce, isEqual } from "es-toolkit/compat";
import { runInAction } from "mobx";
import { Node } from "prosemirror-model";
import type { Selection } from "prosemirror-state";
import { AllSelection, TextSelection } from "prosemirror-state";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useHistory } from "react-router-dom";
import { toast } from "sonner";
import { yUndoPluginKey } from "y-prosemirror";
import type { ProsemirrorData } from "@shared/types";
import { errToString } from "@shared/utils/error";
import { ProsemirrorHelper } from "@shared/utils/ProsemirrorHelper";
import { TextHelper } from "@shared/utils/TextHelper";
import type Document from "~/models/Document";
import Template from "~/models/Template";
import type Revision from "~/models/Revision";
import type { Editor as TEditor } from "~/editor";
import useEventListener from "~/hooks/useEventListener";
import { useLocationSidebarContext } from "~/hooks/useLocationSidebarContext";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { documentEditPath } from "~/utils/routeHelpers";

const AUTOSAVE_DELAY = 3000;
const BLUR_SAVE_DELAY = 250;

export interface EditSessionSnapshot {
  /** Serialized ProseMirror document content captured when entering edit mode. */
  data: ProsemirrorData;
  /** Task summary captured when entering edit mode. */
  tasks: { completed: number; total: number };
  /** Document title captured when entering edit mode. */
  title: string;
  /** Document icon captured when entering edit mode. */
  icon: string | null | undefined;
  /** Document icon color captured when entering edit mode. */
  color: string | null | undefined;
  /** Whether the document was full-width when entering edit mode. */
  fullWidth: boolean;
  /** Template ID associated with the document when entering edit mode. */
  templateId: string | undefined;
}

interface UseDocumentSaveOptions {
  /** The document model being edited. */
  document: Document;
  /** Ref to the editor instance. */
  editorRef: React.RefObject<TEditor | null>;
  /** Whether the document is currently in read-only mode. */
  readOnly: boolean;
}

interface UseDocumentSaveResult {
  isUploading: boolean;
  isSaving: boolean;
  isDiscarding: boolean;
  isPublishing: boolean;
  isEditorDirty: boolean;
  isEmpty: boolean;
  onSave: (options?: {
    done?: boolean;
    publish?: boolean;
    autosave?: boolean;
  }) => Promise<void>;
  onDiscard: () => Promise<void>;
  hasChangesToDiscard: () => boolean;
  setAutosaveSuppressed: (suppressed: boolean) => void;
  onEditorSynced: () => void;
  handleBlurTitle: () => void;
  replaceSelection: (
    template: Template | Revision,
    selection?: Selection
  ) => Promise<void> | undefined;
  handleSelectTemplate: (
    template: Template | Revision
  ) => Promise<void> | undefined;
  handleChangeTitle: (value: string) => void;
  handleChangeIcon: (icon: string | null, color: string | null) => void;
  onFileUploadStart: () => void;
  onFileUploadStop: () => void;
}

export function shouldAutoDeleteDraftOnUnmount({
  isEditorEmpty,
  title,
  createdById,
  currentUserId,
  isDraft,
  isActive,
  hasEmptyTitle,
  isPersistedOnce,
}: {
  isEditorEmpty: boolean;
  title: string;
  createdById?: string;
  currentUserId?: string;
  isDraft: boolean;
  isActive: boolean;
  hasEmptyTitle: boolean;
  isPersistedOnce: boolean;
}) {
  return (
    isEditorEmpty &&
    title.trim() === "" &&
    createdById === currentUserId &&
    isDraft &&
    isActive &&
    hasEmptyTitle &&
    isPersistedOnce
  );
}

/**
 * Strips `undefined`-valued keys from a ProseMirror JSON object so it matches
 * the canonical representation returned by the API.
 *
 * @param data the raw `Node.toJSON()` output.
 * @return the normalized ProseMirror JSON data.
 */
function normalizeProsemirrorData(
  data: Record<string, unknown>
): ProsemirrorData {
  return JSON.parse(JSON.stringify(data)) as ProsemirrorData;
}

/**
 * Captures a deep snapshot of the document's content and editable metadata so
 * changes made during an editing session can be cleanly reverted.
 *
 * @param document the document model.
 * @param doc the live ProseMirror document node, if available.
 * @return the captured edit-session snapshot.
 */
export function createEditSessionSnapshot(
  document: Pick<
    Document,
    "data" | "tasks" | "title" | "icon" | "color" | "fullWidth" | "templateId"
  >,
  doc?: Node
): EditSessionSnapshot {
  const data = doc
    ? normalizeProsemirrorData(doc.toJSON())
    : cloneDeep(document.data);
  const tasks = doc
    ? ProsemirrorHelper.getTasksSummary(doc)
    : {
        completed: document.tasks?.completed ?? 0,
        total: document.tasks?.total ?? 0,
      };

  return {
    data,
    tasks,
    title: document.title,
    icon: document.icon,
    color: document.color,
    fullWidth: document.fullWidth,
    templateId: document.templateId,
  };
}

/**
 * Determines whether any document content or metadata differs from the
 * snapshot captured at the start of the edit session.
 *
 * @param snapshot the snapshot taken when entering edit mode.
 * @param current the current editor content and document metadata.
 * @return true if there are edits that discarding would revert.
 */
export function hasEditSessionChanges(
  snapshot: EditSessionSnapshot | null,
  current: Pick<
    EditSessionSnapshot,
    "data" | "title" | "icon" | "color" | "fullWidth" | "templateId"
  >
): boolean {
  if (!snapshot) {
    return false;
  }

  return (
    !isEqual(snapshot.data, current.data) ||
    snapshot.title !== current.title ||
    (snapshot.icon ?? null) !== (current.icon ?? null) ||
    (snapshot.color ?? null) !== (current.color ?? null) ||
    snapshot.fullWidth !== current.fullWidth ||
    snapshot.templateId !== current.templateId
  );
}

/**
 * Whether saving a document can be skipped because it already exists, is not
 * being published, and neither its editor content nor its persisted metadata
 * fields have changed.
 *
 * @param options the save flags and dirty checks.
 * @return true if the API save can be skipped.
 */
export function shouldSkipDocumentSave({
  publish,
  isNew,
  hasContentChanges,
  hasMetadataChanges,
}: {
  publish?: boolean;
  isNew: boolean;
  hasContentChanges: boolean;
  hasMetadataChanges: boolean;
}): boolean {
  return !publish && !isNew && !hasContentChanges && !hasMetadataChanges;
}

/**
 * Hook that encapsulates save, autosave, discard, dirty-tracking, and template
 * insertion logic for the document editor scene.
 *
 * @param options the document, editor ref, and readOnly flag.
 * @return state values and callbacks for save/discard/dirty management.
 */
export function useDocumentSave({
  document,
  editorRef,
  readOnly,
}: UseDocumentSaveOptions): UseDocumentSaveResult {
  const { auth, ui } = useStores();
  const history = useHistory();
  const sidebarContext = useLocationSidebarContext();

  // State
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isEditorDirty, setIsEditorDirty] = useState(false);
  const [isEmpty, setIsEmpty] = useState(true);
  const [title, setTitle] = useState(document.title);

  // Companion refs for stale closure avoidance
  const isEditorDirtyRef = useRef(isEditorDirty);
  isEditorDirtyRef.current = isEditorDirty;
  const titleRef = useRef(title);
  titleRef.current = title;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const isDiscardingRef = useRef(isDiscarding);
  isDiscardingRef.current = isDiscarding;
  const suppressAutosaveRef = useRef(false);
  const blurSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editSessionSnapshotRef = useRef<EditSessionSnapshot | null>(
    !readOnly
      ? createEditSessionSnapshot(document, editorRef.current?.view.state.doc)
      : null
  );
  const snapshotCapturedFromEditorRef = useRef(
    !readOnly && !!editorRef.current?.view.state.doc
  );

  const updateIsDirty = useCallback(() => {
    const doc = editorRef.current?.view.state.doc;
    const nextData = doc ? normalizeProsemirrorData(doc.toJSON()) : undefined;
    const dirty = !isEqual(nextData, document.data);
    setIsEditorDirty(dirty);
    isEditorDirtyRef.current = dirty;
    const empty = (!doc || ProsemirrorHelper.isEmpty(doc)) && !titleRef.current;
    setIsEmpty(empty);
  }, [document, editorRef]);

  const updateIsDirtyRef = useRef(updateIsDirty);
  useEffect(() => {
    updateIsDirtyRef.current = updateIsDirty;
  });

  const autosaveRef = useRef<ReturnType<typeof debounce> | null>(null);

  const cancelPendingSaves = useCallback(() => {
    autosaveRef.current?.cancel();
    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
      blurSaveTimerRef.current = null;
    }
  }, []);

  const onSave = useCallback(
    async (
      options: {
        done?: boolean;
        publish?: boolean;
        autosave?: boolean;
      } = {}
    ) => {
      if (
        options.autosave &&
        (readOnlyRef.current || suppressAutosaveRef.current)
      ) {
        return;
      }

      cancelPendingSaves();

      // prevent saves when we are already saving or discarding
      if (document.isSaving || isDiscardingRef.current) {
        return;
      }

      // get the latest version of the editor text value
      const doc = editorRef.current?.view.state.doc;
      if (!doc) {
        return;
      }

      // prevent save before anything has been written (single hash is empty doc)
      if (ProsemirrorHelper.isEmpty(doc) && document.title.trim() === "") {
        return;
      }

      const nextData = normalizeProsemirrorData(doc.toJSON());
      const hasContentChanges = !isEqual(nextData, document.data);
      const hasMetadataChanges = document.isDirty();

      // Skip saving when nothing has changed so exiting separate edit mode or
      // pressing save does not create a spurious edit/revision.
      if (
        shouldSkipDocumentSave({
          publish: options.publish,
          isNew: document.isNew,
          hasContentChanges,
          hasMetadataChanges,
        })
      ) {
        isEditorDirtyRef.current = false;
        setIsEditorDirty(false);

        if (options.done) {
          history.push({
            pathname: document.path,
            state: { sidebarContext },
          });
          ui.setActiveDocument(document);
        }
        return;
      }

      document.data = nextData;
      document.tasks = ProsemirrorHelper.getTasksSummary(doc);

      setIsSaving(true);
      setIsPublishing(!!options.publish);

      try {
        const savedDocument = await document.save(undefined, {
          publish: options.publish,
          autosave: options.autosave,
        });
        isEditorDirtyRef.current = false;
        setIsEditorDirty(false);

        if (options.done) {
          history.push({
            pathname: savedDocument.path,
            state: { sidebarContext },
          });
          ui.setActiveDocument(savedDocument);
        } else if (document.isNew) {
          history.push({
            pathname: documentEditPath(savedDocument),
            state: { sidebarContext },
          });
          ui.setActiveDocument(savedDocument);
        }
      } catch (err) {
        toast.error(errToString(err));
      } finally {
        setIsSaving(false);
        setIsPublishing(false);
      }
    },
    [cancelPendingSaves, document, editorRef, history, sidebarContext, ui]
  );

  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });

  const autosave = useMemo(
    () =>
      debounce(
        () =>
          void onSaveRef.current({
            done: false,
            autosave: true,
          }),
        AUTOSAVE_DELAY
      ),
    []
  );
  autosaveRef.current = autosave;

  const setAutosaveSuppressed = useCallback(
    (suppressed: boolean) => {
      suppressAutosaveRef.current = suppressed;
      if (suppressed) {
        cancelPendingSaves();
      }
    },
    [cancelPendingSaves]
  );

  const handleBlurTitle = useCallback(() => {
    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
    }

    blurSaveTimerRef.current = setTimeout(() => {
      blurSaveTimerRef.current = null;
      if (!readOnlyRef.current && !suppressAutosaveRef.current) {
        void onSaveRef.current({ autosave: true });
      }
    }, BLUR_SAVE_DELAY);
  }, []);

  const captureEditSessionSnapshot = useCallback(() => {
    const doc = editorRef.current?.view.state.doc;
    editSessionSnapshotRef.current = createEditSessionSnapshot(document, doc);
    snapshotCapturedFromEditorRef.current = !!doc;
  }, [document, editorRef]);

  const onEditorSynced = useCallback(() => {
    if (!readOnlyRef.current && !snapshotCapturedFromEditorRef.current) {
      captureEditSessionSnapshot();
    }
  }, [captureEditSessionSnapshot]);

  const hasChangesToDiscard = useCallback(() => {
    const doc = editorRef.current?.view.state.doc;
    const currentData = doc
      ? normalizeProsemirrorData(doc.toJSON())
      : document.data;

    return hasEditSessionChanges(editSessionSnapshotRef.current, {
      data: currentData,
      title: document.title,
      icon: document.icon,
      color: document.color,
      fullWidth: document.fullWidth,
      templateId: document.templateId,
    });
  }, [document, editorRef]);

  const onDiscard = useCallback(async () => {
    if (document.isSaving || isDiscardingRef.current) {
      return;
    }

    cancelPendingSaves();
    suppressAutosaveRef.current = true;
    isDiscardingRef.current = true;
    setIsDiscarding(true);

    const snapshot = editSessionSnapshotRef.current;

    try {
      let targetDocument = document;

      if (snapshot) {
        const editor = editorRef.current;
        if (editor) {
          const { view, schema } = editor;
          const currentData = normalizeProsemirrorData(view.state.doc.toJSON());

          if (!isEqual(currentData, snapshot.data)) {
            const snapshotDoc = Node.fromJSON(schema, snapshot.data);
            view.dispatch(
              view.state.tr.replaceWith(
                0,
                view.state.doc.content.size,
                snapshotDoc.content
              )
            );
          }

          // Clear the Yjs undo stack so discarded edits are not brought back via undo/redo.
          yUndoPluginKey.getState(view.state)?.undoManager?.clear();
        }

        setTitle(snapshot.title);
        titleRef.current = snapshot.title;

        runInAction(() => {
          document.title = snapshot.title;
          document.icon = snapshot.icon;
          document.color = snapshot.color;
          document.fullWidth = snapshot.fullWidth;
          document.templateId = snapshot.templateId;
          document.data = cloneDeep(snapshot.data);
          document.tasks = { ...snapshot.tasks };
        });

        // Only contact the API if metadata was already autosaved during this
        // edit session so the server matches the reverted state.
        if (document.isDirty()) {
          targetDocument = await document.save(
            {
              title: snapshot.title,
              icon: snapshot.icon,
              color: snapshot.color,
              fullWidth: snapshot.fullWidth,
              templateId: snapshot.templateId,
            },
            { autosave: true }
          );
        }
      }

      isEditorDirtyRef.current = false;
      setIsEditorDirty(false);
      editSessionSnapshotRef.current = null;
      snapshotCapturedFromEditorRef.current = false;

      history.push({
        pathname: targetDocument.path,
        state: { sidebarContext },
      });
      ui.setActiveDocument(targetDocument);
    } catch (err) {
      toast.error(errToString(err));
    } finally {
      isDiscardingRef.current = false;
      setIsDiscarding(false);
      suppressAutosaveRef.current = false;
    }
  }, [cancelPendingSaves, document, editorRef, history, sidebarContext, ui]);

  /**
   * Replaces the given selection with a template, if no selection is provided
   * then the template is inserted at the beginning of the document.
   *
   * @param template the template to use.
   * @param selection the selection to replace, if any.
   */
  const replaceSelection = useCallback(
    (template: Template | Revision, selection?: Selection) => {
      const editor = editorRef.current;

      if (!editor) {
        return;
      }

      const { view, schema } = editor;
      const sel = selection ?? TextSelection.near(view.state.doc.resolve(0));
      const doc = Node.fromJSON(
        schema,
        ProsemirrorHelper.replaceTemplateVariables(template.data, auth.user!)
      );

      if (doc) {
        view.dispatch(
          view.state.tr.setSelection(sel).replaceSelectionWith(doc)
        );
      }

      setIsEditorDirty(true);
      isEditorDirtyRef.current = true;

      if (template instanceof Template) {
        document.templateId = template.id;
        document.fullWidth = template.fullWidth;
      }

      if (!titleRef.current) {
        const newTitle = TextHelper.replaceTemplateVariables(
          template.title,
          auth.user!
        );
        setTitle(newTitle);
        titleRef.current = newTitle;
        document.title = newTitle;
      }
      if (template.icon) {
        document.icon = template.icon;
      }
      if (template.color) {
        document.color = template.color;
      }

      document.data = cloneDeep(template.data);
      updateIsDirtyRef.current();

      return onSaveRef.current({
        autosave: true,
        publish: false,
        done: false,
      });
    },
    [auth, document, editorRef]
  );

  const handleSelectTemplate = useCallback(
    async (template: Template | Revision) => {
      const editor = editorRef.current;
      if (!editor) {
        return;
      }

      const { view } = editor;
      const doc = view.state.doc;

      return replaceSelection(
        template,
        ProsemirrorHelper.isEmpty(doc)
          ? new AllSelection(doc)
          : view.state.selection
      );
    },
    [editorRef, replaceSelection]
  );

  const onFileUploadStart = useCallback(() => {
    setIsUploading(true);
  }, []);

  const onFileUploadStop = useCallback(() => {
    setIsUploading(false);
  }, []);

  const handleChangeTitle = useCallback(
    (value: string) => {
      setTitle(value);
      titleRef.current = value;
      document.title = value;
      updateIsDirtyRef.current();
      autosave();
    },
    [document, autosave]
  );

  const handleChangeIcon = useCallback(
    (icon: string | null, color: string | null) => {
      document.icon = icon;
      document.color = color;
      void onSaveRef.current();
    },
    [document]
  );

  // Initial dirty check on mount
  useEffect(() => {
    updateIsDirty();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-capture snapshot when switching to a different document while editing
  const prevDocumentIdRef = useRef(document.id);
  useEffect(() => {
    if (prevDocumentIdRef.current !== document.id) {
      prevDocumentIdRef.current = document.id;
      setTitle(document.title);
      titleRef.current = document.title;

      if (!readOnly) {
        captureEditSessionSnapshot();
      } else {
        editSessionSnapshotRef.current = null;
        snapshotCapturedFromEditorRef.current = false;
      }
    }
  }, [document.id, document.title, readOnly, captureEditSessionSnapshot]);

  // Capture a snapshot when entering edit mode and cancel pending saves on exit
  const prevReadOnlyRef = useRef(readOnly);
  useEffect(() => {
    if (prevReadOnlyRef.current && !readOnly) {
      captureEditSessionSnapshot();
      updateIsDirty();
    } else if (!prevReadOnlyRef.current && readOnly) {
      cancelPendingSaves();
      editSessionSnapshotRef.current = null;
      snapshotCapturedFromEditorRef.current = false;
    }
    prevReadOnlyRef.current = readOnly;
  }, [readOnly, captureEditSessionSnapshot, cancelPendingSaves, updateIsDirty]);

  // The title is not synced through collaboration, so send a pending title
  // autosave with a request that outlives the page.
  useEventListener("pagehide", () => {
    if (document.isNew || !document.isDirty()) {
      return;
    }
    void client.post(
      "/documents.update",
      { id: document.id, title: document.title, autosave: true },
      { keepalive: true, retry: false }
    );
  });

  // Auto-delete/auto-save on unmount + debounce cleanup
  const isMountedRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
      cancelPendingSaves();

      // Read the editor now, as it may be destroyed by the time the check runs.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      const currentDoc = editorRef.current?.view.state.doc;
      const isEditorEmpty =
        !currentDoc || ProsemirrorHelper.isEmpty(currentDoc);
      const currentTitle = titleRef.current;

      // Defer the check so that a StrictMode remount does not count as an unmount.
      queueMicrotask(() => {
        if (isMountedRef.current) {
          return;
        }

        if (
          shouldAutoDeleteDraftOnUnmount({
            isEditorEmpty,
            title: currentTitle,
            createdById: document.createdBy?.id,
            currentUserId: auth.user?.id,
            isDraft: document.isDraft,
            isActive: document.isActive,
            hasEmptyTitle: document.hasEmptyTitle,
            isPersistedOnce: document.isPersistedOnce,
          })
        ) {
          void document.delete();
        } else if (document.isDirty()) {
          void document.save(undefined, {
            autosave: true,
          });
        }
      });
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isUploading,
    isSaving,
    isDiscarding,
    isPublishing,
    isEditorDirty,
    isEmpty,
    onSave,
    onDiscard,
    hasChangesToDiscard,
    setAutosaveSuppressed,
    onEditorSynced,
    handleBlurTitle,
    replaceSelection,
    handleSelectTemplate,
    handleChangeTitle,
    handleChangeIcon,
    onFileUploadStart,
    onFileUploadStop,
  };
}
