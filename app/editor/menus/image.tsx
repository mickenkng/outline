import {
  TrashIcon,
  DownloadIcon,
  ReplaceIcon,
  AlignLeftIcon,
  AlignRightIcon,
  AlignCenterIcon,
  EditIcon,
  CommentIcon,
  LinkIcon,
  PlusIcon,
} from "outline-icons";
import { NodeSelection } from "prosemirror-state";
import { isNodeActive } from "@shared/editor/queries/isNodeActive";
import { InlineIconMaxWidth } from "@shared/editor/components/Image";
import { getImageRow } from "@shared/editor/lib/imageRow";
import type { MenuItem, SelectionContext } from "@shared/editor/types";
import { metaDisplay } from "@shared/utils/keyboard";
import { ImageSource } from "@shared/editor/lib/FileHelper";
import { ArrowLeftIcon, ArrowRightIcon } from "~/components/Icons/ArrowIcon";
import {
  ImageBreakTextIcon,
  ImageShadowIcon,
  ImageWrapTextIcon,
} from "~/components/Icons/ImageLayoutIcons";
import Desktop from "~/utils/Desktop";
import { isMarkActive } from "@shared/editor/queries/isMarkActive";
import { t } from "i18next";

/**
 * Returns menu items for the image selection toolbar.
 *
 * @param ctx - the current selection context.
 * @param canComment - whether the user has permission to comment on the document.
 * @returns an array of menu items.
 */
export default function imageMenuItems(
  ctx: SelectionContext,
  canComment: boolean
): MenuItem[] {
  if (ctx.readOnly) {
    if (!canComment) {
      return [];
    }
    return [
      {
        name: "comment",
        tooltip: t("Comment"),
        label: t("Comment"),
        shortcut: `${metaDisplay}+⌥+M`,
        icon: <CommentIcon />,
      },
    ];
  }
  const { schema, state } = ctx;
  const isWrapLeft = isNodeActive(schema.nodes.image, {
    layoutClass: "left-50",
  });
  const isWrapRight = isNodeActive(schema.nodes.image, {
    layoutClass: "right-50",
  });
  const isBlockLeft = isNodeActive(schema.nodes.image, {
    layoutClass: "block-left",
  });
  const isBlockRight = isNodeActive(schema.nodes.image, {
    layoutClass: "block-right",
  });
  const isFullWidthAligned = isNodeActive(schema.nodes.image, {
    layoutClass: "full-width",
  });
  const isWrapMode = (s: typeof state) => isWrapLeft(s) || isWrapRight(s);
  const isBreakTextMode = (s: typeof state) =>
    isNodeActive(schema.nodes.image)(s) && !isWrapMode(s);
  const isBlockCenter = (s: typeof state) =>
    isBreakTextMode(s) &&
    !isBlockLeft(s) &&
    !isBlockRight(s) &&
    !isFullWidthAligned(s);
  const isDiagram = isNodeActive(schema.nodes.image, {
    source: ImageSource.DiagramsNet,
  });
  const isEmptyDiagram = isNodeActive(schema.nodes.image, {
    source: ImageSource.DiagramsNet,
    src: "",
  });

  // Small images are displayed as inline icons, so alignment controls don't apply.
  const selectedNode =
    state.selection instanceof NodeSelection ? state.selection.node : undefined;
  const isInlineIcon =
    selectedNode?.type === schema.nodes.image &&
    selectedNode.attrs.layoutClass !== "full-width" &&
    !!selectedNode.attrs.width &&
    selectedNode.attrs.width < InlineIconMaxWidth;

  const imageRow =
    state.selection instanceof NodeSelection &&
    selectedNode?.type === schema.nodes.image &&
    state.selection.$from.depth >= 1 &&
    state.selection.$from.parent.type.name === "paragraph"
      ? getImageRow(
          state.selection.$from.parent,
          state.selection.$from.before()
        )
      : null;
  const rowIndex = imageRow
    ? imageRow.findIndex((item) => item.pos === state.selection.from)
    : -1;
  const isInImageRow = !!imageRow && rowIndex !== -1;
  const showLayoutControls = !isEmptyDiagram(state) && !isInlineIcon;
  const inWrapMode = isWrapMode(state);

  return [
    {
      name: "setImageBreakText",
      tooltip: t("Break text"),
      icon: <ImageBreakTextIcon />,
      active: isBreakTextMode,
      visible: showLayoutControls,
    },
    {
      name: "setImageWrapText",
      tooltip: t("Wrap text"),
      icon: <ImageWrapTextIcon />,
      active: isWrapMode,
      visible: showLayoutControls,
    },
    {
      name: "separator",
      visible: showLayoutControls,
    },
    {
      name: "alignLeft",
      tooltip: t("Align left"),
      icon: <AlignLeftIcon />,
      active: (s) => isBlockLeft(s) || isWrapLeft(s),
      visible: showLayoutControls,
    },
    {
      name: "alignCenter",
      tooltip: t("Align center"),
      icon: <AlignCenterIcon />,
      active: isBlockCenter,
      visible: showLayoutControls && !inWrapMode,
    },
    {
      name: "alignRight",
      tooltip: t("Align right"),
      icon: <AlignRightIcon />,
      active: (s) => isBlockRight(s) || isWrapRight(s),
      visible: showLayoutControls,
    },
    {
      name: "addImageToRow",
      tooltip: t("Add image to row"),
      icon: <PlusIcon />,
      visible: showLayoutControls && !inWrapMode && !isFullWidthAligned(state),
    },
    {
      name: "moveImageInRow",
      tooltip: t("Move left"),
      icon: <ArrowLeftIcon />,
      attrs: { direction: -1 },
      visible: isInImageRow && showLayoutControls,
      disabled: rowIndex <= 0,
    },
    {
      name: "moveImageInRow",
      tooltip: t("Move right"),
      icon: <ArrowRightIcon />,
      attrs: { direction: 1 },
      visible: isInImageRow && showLayoutControls,
      disabled: !imageRow || rowIndex >= imageRow.length - 1,
    },
    {
      name: "separator",
      visible: !isInlineIcon,
    },
    {
      name: "toggleImageShadow",
      tooltip: t("Shadow"),
      icon: <ImageShadowIcon />,
      active: (s) =>
        s.selection instanceof NodeSelection &&
        s.selection.node.type === schema.nodes.image &&
        s.selection.node.attrs.shadow !== false,
      visible: showLayoutControls,
    },
    {
      name: "dimensions",
      tooltip: `${t("Width")} × ${t("Height")}`,
      visible: !isFullWidthAligned(state) && !isEmptyDiagram(state),
      skipIcon: true,
    },
    {
      name: "separator",
    },
    {
      name: "editDiagram",
      tooltip: t("Edit diagram"),
      icon: <EditIcon />,
      visible: isDiagram(state) && !Desktop.isElectron(),
    },
    {
      name: "downloadImage",
      tooltip: t("Download image"),
      icon: <DownloadIcon />,
      visible: !!fetch && !isEmptyDiagram(state),
    },
    {
      tooltip: t("Replace image"),
      icon: <ReplaceIcon />,
      visible: !isDiagram(state),
      children: [
        {
          name: "replaceImage",
          label: t("Upload an image"),
        },
        {
          name: "editImageUrl",
          label: t("Edit image URL"),
        },
      ],
    },
    {
      name: "deleteImage",
      tooltip: t("Delete image"),
      icon: <TrashIcon />,
    },
    {
      name: "separator",
    },
    {
      name: "linkOnImage",
      tooltip: t("Create link"),
      shortcut: `${metaDisplay}+K`,
      active: isMarkActive(schema.marks.link),
      icon: <LinkIcon />,
    },
    {
      name: "commentOnImage",
      tooltip: t("Comment"),
      shortcut: `${metaDisplay}+⌥+M`,
      icon: <CommentIcon />,
    },
  ];
}
