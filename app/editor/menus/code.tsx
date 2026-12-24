import {
  CollapsedIcon,
  CollapseIcon,
  CopyIcon,
  DocumentIcon,
  EditIcon,
  ExpandedIcon,
  TextWrapIcon,
} from "outline-icons";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { NodeSelection } from "prosemirror-state";
import {
  pluginKey as mermaidPluginKey,
  type MermaidState,
} from "@shared/editor/extensions/Mermaid";
import {
  getFrequentCodeLanguages,
  codeLanguages,
  getLabelForLanguage,
} from "@shared/editor/lib/code";
import { isMermaid } from "@shared/editor/lib/isCode";
import { isCodeBlockWrapped } from "@shared/editor/nodes/CodeFence";
import { t } from "i18next";
import type {
  MenuItem,
  NodeWithPos,
  SelectionContext,
} from "@shared/editor/types";
import { metaDisplay } from "@shared/utils/keyboard";

/**
 * Returns menu items for the code block selection toolbar.
 *
 * @param ctx - the current selection context.
 * @param codeBlock - the code block to act on, defaults to the selected one.
 * @returns an array of menu items.
 */
export default function codeMenuItems(
  ctx: SelectionContext,
  codeBlock?: NodeWithPos
): MenuItem[] {
  const { state, readOnly } = ctx;
  const { selection } = state;
  const { node, pos } =
    codeBlock ??
    (selection instanceof NodeSelection
      ? { node: selection.node, pos: selection.from }
      : { node: selection.$from.node(), pos: selection.$from.before() });

  const frequentLanguages = getFrequentCodeLanguages();

  const frequentLangMenuItems = frequentLanguages.map((value) => {
    const label = codeLanguages[value]?.label;
    return langToMenuItem({ node, value, label });
  });

  const remainingLangMenuItems = Object.entries(codeLanguages)
    .filter(
      ([value, item]) =>
        !item.alias &&
        !frequentLanguages.includes(value as keyof typeof codeLanguages)
    )
    .map(([value, item]) => langToMenuItem({ node, value, label: item.label }));

  const getLanguageMenuItems = () =>
    frequentLangMenuItems.length
      ? [
          ...frequentLangMenuItems,
          { name: "separator" },
          ...remainingLangMenuItems,
        ]
      : remainingLangMenuItems;

  const isEditingMermaid = !!(mermaidPluginKey.getState(state) as MermaidState)
    ?.editingId;
  const isCodeVisible = !isMermaid(node) || isEditingMermaid;
  const readingCollapse = node.attrs.collapsed as boolean | null;

  const readingCollapseTooltip =
    readingCollapse === true
      ? t("Collapsed in reading mode")
      : readingCollapse === false
        ? t("Expanded in reading mode")
        : t("Reading mode collapse");

  const getReadingCollapseMenuItems = (): MenuItem[] => [
    {
      name: "setCodeBlockReadingCollapse",
      label: t("Auto"),
      active: () => readingCollapse === null,
      attrs: { pos, collapsed: null },
    },
    {
      name: "setCodeBlockReadingCollapse",
      label: t("Collapsed in reading mode"),
      active: () => readingCollapse === true,
      attrs: { pos, collapsed: true },
    },
    {
      name: "setCodeBlockReadingCollapse",
      label: t("Expanded in reading mode"),
      active: () => readingCollapse === false,
      attrs: { pos, collapsed: false },
    },
  ];

  return [
    {
      name: "copyToClipboard",
      icon: <CopyIcon />,
      label: readOnly
        ? getLabelForLanguage(node.attrs.language ?? "none")
        : undefined,
      tooltip: t("Copy"),
      attrs: { pos },
    },
    {
      name: "separator",
    },
    {
      name: "edit_mermaid",
      icon: <EditIcon />,
      tooltip: t("Edit diagram"),
      shortcut: `${metaDisplay} Enter`,
      visible: isMermaid(node) && !isEditingMermaid && !readOnly,
    },
    {
      name: "separator",
    },
    {
      name: "editCodeBlockTitle",
      icon: <DocumentIcon />,
      tooltip: node.attrs.title ? t("Edit title") : t("Add title"),
      active: () => Boolean(node.attrs.title),
      attrs: { pos },
      visible: !readOnly && isCodeVisible,
    },
    {
      name: "toggleCodeBlockWrap",
      icon: <TextWrapIcon />,
      tooltip: t("Wrap text"),
      active: () => isCodeBlockWrapped(state, pos, node),
      attrs: { pos },
      visible: isCodeVisible,
    },
    {
      name: "setCodeBlockReadingCollapse",
      icon: readingCollapse === true ? <CollapsedIcon /> : <CollapseIcon />,
      tooltip: readingCollapseTooltip,
      active: () => typeof readingCollapse === "boolean",
      children: getReadingCollapseMenuItems(),
      visible: !readOnly && isCodeVisible,
    },
    {
      name: "separator",
    },
    {
      name: "code_block",
      label: getLabelForLanguage(node.attrs.language ?? "none"),
      icon: <ExpandedIcon />,
      children: getLanguageMenuItems(),
      visible: !readOnly,
    },
  ];
}

const langToMenuItem = ({
  node,
  value,
  label,
}: {
  node: ProseMirrorNode;
  value: string;
  label: string;
}): MenuItem => ({
  name: "code_block",
  label,
  active: () => (node.attrs.language ?? "none") === value,
  attrs: {
    language: value,
  },
});
