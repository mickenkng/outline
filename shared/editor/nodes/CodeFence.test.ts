import i18next from "i18next";
import { DOMParser, DOMSerializer, Schema } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { beforeAll, describe, expect, it, vi } from "vitest";
import ExtensionManager from "../lib/ExtensionManager";
import { EditorStyleHelper } from "../styles/EditorStyleHelper";
import CodeBlock from "./CodeBlock";
import CodeFence, {
  collapseKey,
  isCodeBlockWrapped,
  parseFenceInfo,
  serializeFenceInfo,
} from "./CodeFence";
import Doc from "./Doc";
import Paragraph from "./Paragraph";
import Text from "./Text";

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({ lng: "en", resources: {} });
  }
});

function createTestEditor(options: { readOnly?: boolean } = {}) {
  const readOnly = Boolean(options.readOnly);
  const mockEditor = {
    props: {
      readOnly,
      onNotice: vi.fn(),
    },
  };

  const manager = new ExtensionManager(
    [new Doc(), new Paragraph(), new Text(), new CodeFence(), new CodeBlock()],
    // @ts-expect-error minimal editor mock for unit tests
    mockEditor
  );

  const schema = new Schema({
    nodes: manager.nodes,
    marks: manager.marks,
  });

  const plugins = manager.plugins;
  const parser = manager.parser({ schema, plugins: manager.rulePlugins });
  const serializer = manager.serializer();
  const codeFenceExtension = manager.extensions.find(
    (ext): ext is CodeFence =>
      ext instanceof CodeFence && ext.name === "code_fence"
  );

  return {
    schema,
    plugins,
    parser,
    serializer,
    codeFenceExtension,
    mockEditor,
    createState(docJson: Record<string, unknown>) {
      const doc = schema.nodeFromJSON(docJson);
      return EditorState.create({ schema, doc, plugins });
    },
    createView(docJson: Record<string, unknown>) {
      const doc = schema.nodeFromJSON(docJson);
      const state = EditorState.create({ schema, doc, plugins });
      const mount = document.createElement("div");
      document.body.appendChild(mount);
      const view = new EditorView(mount, {
        state,
        editable: () => !mockEditor.props.readOnly,
      });

      const viewCommands: Record<string, (attrs?: unknown) => void> =
        manager.commands({ schema, view });

      return {
        view,
        commands: viewCommands,
        cleanup() {
          view.destroy();
          mount.remove();
        },
      };
    },
  };
}

describe("CodeFence fence info parsing and serialization", () => {
  it("parses and serializes language, title, and collapsed state", () => {
    const serialized = serializeFenceInfo({
      language: "cisco-ios",
      title: "core-router.cfg",
      collapsed: true,
    });
    expect(serialized).toBe('cisco-ios title="core-router.cfg" collapsed=true');

    expect(parseFenceInfo(serialized)).toEqual({
      language: "cisco-ios",
      title: "core-router.cfg",
      collapsed: true,
    });
  });

  it("handles titles with spaces, quotes, and backslashes safely", () => {
    const serialized = serializeFenceInfo({
      language: "bash",
      title: 'C:\\configs\\"edge router".sh',
      collapsed: false,
    });

    expect(parseFenceInfo(serialized)).toEqual({
      language: "bash",
      title: 'C:\\configs\\"edge router".sh',
      collapsed: false,
    });
  });

  it("supports metadata when language is empty", () => {
    const serialized = serializeFenceInfo({
      language: "",
      title: "notes.txt",
      collapsed: true,
    });
    expect(serialized).toBe('title="notes.txt" collapsed=true');

    expect(parseFenceInfo(serialized)).toEqual({
      language: "",
      title: "notes.txt",
      collapsed: true,
    });
  });

  it("strips backticks and newlines from titles", () => {
    expect(
      serializeFenceInfo({
        language: "ts",
        title: "app```ts\nmalicious",
      })
    ).toBe('ts title="apptsmalicious"');
  });

  it("preserves legacy single-token language parsing", () => {
    expect(parseFenceInfo(" • a whole sentence here")).toEqual({
      language: "•",
      title: null,
      collapsed: null,
    });
  });
});

describe("CodeFence markdown round-trip", () => {
  it("round-trips title and reading-mode collapse state through markdown", () => {
    const { schema, parser, serializer } = createTestEditor();
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "code_block",
          attrs: {
            language: "yaml",
            title: "docker-compose.yml",
            collapsed: true,
          },
          content: [
            { type: "text", text: "services:\n  web:\n    image: nginx" },
          ],
        },
      ],
    });

    const markdown = serializer.serialize(doc);
    expect(markdown).toContain(
      '```yaml title="docker-compose.yml" collapsed=true'
    );

    const reparsed = parser.parse(markdown);
    expect(reparsed?.firstChild?.attrs).toMatchObject({
      language: "yaml",
      title: "docker-compose.yml",
      collapsed: true,
    });
  });

  it("preserves title, wrap, and collapsed when switching language", () => {
    const { schema, createState, codeFenceExtension } = createTestEditor();
    let state = createState({
      type: "doc",
      content: [
        {
          type: "code_fence",
          attrs: {
            language: "javascript",
            wrap: true,
            title: "script.ts",
            collapsed: true,
          },
          content: [{ type: "text", text: "const a = 1;" }],
        },
      ],
    });

    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 2))
    );

    const cmd = codeFenceExtension?.commands({
      type: schema.nodes.code_fence,
      schema,
    }).code_block;

    cmd?.({ language: "typescript" })(state, (tr) => {
      state = state.apply(tr);
    });

    expect(state.doc.firstChild?.attrs).toMatchObject({
      language: "typescript",
      wrap: true,
      title: "script.ts",
      collapsed: true,
    });
  });
});

describe.runIf(typeof document !== "undefined")(
  "CodeFence DOM, collapse, wrap, and title editing",
  () => {
    it("round-trips title, wrap, and collapsed through DOM without leaking title into code", () => {
      const { schema } = createTestEditor();
      const doc = schema.nodeFromJSON({
        type: "doc",
        content: [
          {
            type: "code_fence",
            attrs: {
              language: "typescript",
              wrap: true,
              title: "server/index.ts",
              collapsed: false,
            },
            content: [{ type: "text", text: "const x = 1;\nconst y = 2;" }],
          },
        ],
      });

      const fragment = DOMSerializer.fromSchema(schema).serializeFragment(
        doc.content
      );
      const wrapper = document.createElement("div");
      wrapper.appendChild(fragment);

      const parsed = DOMParser.fromSchema(schema).parse(wrapper);
      expect(parsed.firstChild?.type.name).toBe("code_fence");
      expect(parsed.firstChild?.attrs).toMatchObject({
        language: "typescript",
        wrap: true,
        title: "server/index.ts",
        collapsed: false,
      });
      expect(parsed.firstChild?.textContent).toBe("const x = 1;\nconst y = 2;");
    });

    it("keeps explicitly collapsed blocks expanded in edit mode and collapses them in reading mode", () => {
      const env = createTestEditor({ readOnly: false });
      const { view, commands, cleanup } = env.createView({
        type: "doc",
        content: [
          {
            type: "code_fence",
            attrs: { language: "bash", title: "deploy.sh", collapsed: null },
            content: [{ type: "text", text: "echo hello\necho world" }],
          },
        ],
      });

      try {
        // Configure collapsed in reading mode while in edit mode.
        commands.setCodeBlockReadingCollapse({ pos: 0, collapsed: true });
        expect(view.state.doc.firstChild?.attrs.collapsed).toBe(true);

        // Should stay expanded while editing.
        expect(collapseKey.getState(view.state)?.collapsedBlocks.has(0)).toBe(
          false
        );

        // Edit-mode badge should indicate the reading-mode setting.
        const badge = view.dom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.codeBlockBadge}`
        );
        expect(badge?.style.display).not.toBe("none");
        expect(badge?.textContent).toBe("Collapsed in reading mode");

        // Switch to reading mode -> block should immediately collapse and become collapsible.
        env.mockEditor.props.readOnly = true;
        view.dispatch(
          view.state.tr
            .setMeta(collapseKey, { readOnly: true })
            .setMeta("addToHistory", false)
        );

        const readingCollapse = collapseKey.getState(view.state);
        expect(readingCollapse?.collapsibleBlocks.has(0)).toBe(true);
        expect(readingCollapse?.collapsedBlocks.has(0)).toBe(true);
        expect(badge?.style.display).toBe("none");

        // Reader can expand it locally via toggle.
        view.dispatch(
          view.state.tr
            .setMeta(collapseKey, { toggle: 0 })
            .setMeta("addToHistory", false)
        );
        expect(collapseKey.getState(view.state)?.collapsedBlocks.has(0)).toBe(
          false
        );

        // Switch back to edit mode -> remains expanded and shows edit badge again.
        env.mockEditor.props.readOnly = false;
        view.dispatch(
          view.state.tr
            .setMeta(collapseKey, { readOnly: false })
            .setMeta("addToHistory", false)
        );
        expect(collapseKey.getState(view.state)?.collapsedBlocks.has(0)).toBe(
          false
        );
        expect(badge?.style.display).not.toBe("none");
      } finally {
        cleanup();
      }
    });

    it("respects collapsed=false on tall code blocks in reading mode", () => {
      vi.stubGlobal("innerHeight", 600);
      const env = createTestEditor({ readOnly: true });
      const manyLines = Array.from({ length: 40 }, (_, i) => `line ${i}`).join(
        "\n"
      );
      const { view, cleanup } = env.createView({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "x".repeat(2000) }],
          },
          {
            type: "code_fence",
            attrs: { language: "text", collapsed: false },
            content: [{ type: "text", text: manyLines }],
          },
          {
            type: "code_fence",
            attrs: { language: "text", collapsed: null },
            content: [{ type: "text", text: manyLines }],
          },
        ],
      });

      try {
        const state = collapseKey.getState(view.state);
        const firstCodePos = view.state.doc.child(0).nodeSize;
        const secondCodePos = firstCodePos + view.state.doc.child(1).nodeSize;

        // Explicit collapsed=false starts expanded even though it is tall.
        expect(state?.collapsibleBlocks.has(firstCodePos)).toBe(true);
        expect(state?.collapsedBlocks.has(firstCodePos)).toBe(false);

        // Auto (collapsed=null) still auto-collapses when tall and <= 50% of doc text.
        expect(state?.collapsibleBlocks.has(secondCodePos)).toBe(true);
        expect(state?.collapsedBlocks.has(secondCodePos)).toBe(true);
      } finally {
        cleanup();
        vi.unstubAllGlobals();
      }
    });

    it("toggles wrap locally in read-only mode without mutating the document", () => {
      const env = createTestEditor({ readOnly: true });
      const { view, commands, cleanup } = env.createView({
        type: "doc",
        content: [
          {
            type: "code_fence",
            attrs: { language: "bash", wrap: false },
            content: [{ type: "text", text: "echo very long line" }],
          },
          {
            type: "code_fence",
            attrs: { language: "bash", wrap: true },
            content: [{ type: "text", text: "echo already wrapped" }],
          },
        ],
      });

      try {
        const initialDoc = view.state.doc;
        const firstPos = 0;
        const secondPos = view.state.doc.child(0).nodeSize;

        expect(
          isCodeBlockWrapped(view.state, firstPos, view.state.doc.child(0))
        ).toBe(false);
        expect(
          isCodeBlockWrapped(view.state, secondPos, view.state.doc.child(1))
        ).toBe(true);

        // Turn wrap ON for unwrapped block in read-only mode.
        commands.toggleCodeBlockWrap({ pos: firstPos });
        expect(view.state.doc).toBe(initialDoc);
        expect(
          isCodeBlockWrapped(view.state, firstPos, view.state.doc.child(0))
        ).toBe(true);

        const blocks = view.dom.querySelectorAll<HTMLElement>(
          `.${EditorStyleHelper.codeBlock}`
        );
        expect(blocks[0].classList.contains("with-line-wrap")).toBe(true);

        // Turn wrap OFF for wrapped block in read-only mode.
        commands.toggleCodeBlockWrap({ pos: secondPos });
        expect(view.state.doc).toBe(initialDoc);
        expect(
          isCodeBlockWrapped(view.state, secondPos, view.state.doc.child(1))
        ).toBe(false);
        expect(blocks[1].classList.contains("without-line-wrap")).toBe(true);

        // Switching to edit mode clears local overrides.
        env.mockEditor.props.readOnly = false;
        view.dispatch(
          view.state.tr
            .setMeta(collapseKey, { readOnly: false })
            .setMeta("addToHistory", false)
        );
        expect(
          isCodeBlockWrapped(view.state, firstPos, view.state.doc.child(0))
        ).toBe(false);
        expect(
          isCodeBlockWrapped(view.state, secondPos, view.state.doc.child(1))
        ).toBe(true);
      } finally {
        cleanup();
      }
    });

    it("opens, commits, and reverts code block title inline without destroying the NodeView", () => {
      const env = createTestEditor({ readOnly: false });
      const { view, commands, cleanup } = env.createView({
        type: "doc",
        content: [
          {
            type: "code_fence",
            attrs: { language: "json", title: null },
            content: [{ type: "text", text: '{"ok": true}' }],
          },
        ],
      });

      try {
        const header = view.dom.querySelector<HTMLElement>(
          `.${EditorStyleHelper.codeBlockHeader}`
        );
        const input = view.dom.querySelector<HTMLInputElement>(
          `.${EditorStyleHelper.codeBlockTitleInput}`
        );
        expect(header?.style.display).toBe("none");

        commands.editCodeBlockTitle({ pos: 0 });
        expect(header?.style.display).not.toBe("none");
        expect(document.activeElement).toBe(input);

        if (input) {
          input.value = "package.json";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }

        // NodeView stays intact (same input element remains in DOM) and attr updates.
        expect(view.dom.contains(input)).toBe(true);
        expect(view.state.doc.firstChild?.attrs.title).toBe("package.json");

        // Escape reverts to title before edit.
        input?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
        expect(view.state.doc.firstChild?.attrs.title).toBeNull();
      } finally {
        cleanup();
      }
    });
  }
);
