import {
  TrashIcon,
  DownloadIcon,
  ReplaceIcon,
  AlignImageLeftIcon,
  AlignImageRightIcon,
  AlignImageCenterIcon,
  AlignFullWidthIcon,
  EditIcon,
  CommentIcon,
  LinkIcon,
  PlusIcon,
} from "outline-icons";
import { NodeSelection } from "prosemirror-state";
import { isNodeActive } from "@shared/editor/queries/isNodeActive";
import { InlineIconMaxWidth } from "@shared/editor/components/Image";
import { getCenteredImageRow } from "@shared/editor/lib/imageRow";
import type { MenuItem, SelectionContext } from "@shared/editor/types";
import { metaDisplay } from "@shared/utils/keyboard";
import { ImageSource } from "@shared/editor/lib/FileHelper";
import { ArrowLeftIcon, ArrowRightIcon } from "~/components/Icons/ArrowIcon";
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
  const isLeftAligned = isNodeActive(schema.nodes.image, {
    layoutClass: "left-50",
  });
  const isRightAligned = isNodeActive(schema.nodes.image, {
    layoutClass: "right-50",
  });
  const isFullWidthAligned = isNodeActive(schema.nodes.image, {
    layoutClass: "full-width",
  });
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

  const centeredRow =
    state.selection instanceof NodeSelection &&
    selectedNode?.type === schema.nodes.image &&
    state.selection.$from.depth >= 1 &&
    state.selection.$from.parent.type.name === "paragraph"
      ? getCenteredImageRow(
          state.selection.$from.parent,
          state.selection.$from.before()
        )
      : null;
  const rowIndex = centeredRow
    ? centeredRow.findIndex((item) => item.pos === state.selection.from)
    : -1;
  const isInCenteredRow = !!centeredRow && rowIndex !== -1;

  return [
    {
      name: "alignLeft",
      tooltip: t("Align left"),
      icon: <AlignImageLeftIcon />,
      active: isLeftAligned,
      visible: !isEmptyDiagram(state) && !isInlineIcon,
    },
    {
      name: "alignCenter",
      tooltip: t("Align center"),
      icon: <AlignImageCenterIcon />,
      active: (state) =>
        isNodeActive(schema.nodes.image)(state) &&
        !isLeftAligned(state) &&
        !isRightAligned(state) &&
        !isFullWidthAligned(state),
      visible: !isEmptyDiagram(state) && !isInlineIcon,
    },
    {
      name: "alignRight",
      tooltip: t("Align right"),
      icon: <AlignImageRightIcon />,
      active: isRightAligned,
      visible: !isEmptyDiagram(state) && !isInlineIcon,
    },
    {
      name: "alignFullWidth",
      tooltip: t("Full width"),
      icon: <AlignFullWidthIcon />,
      active: isFullWidthAligned,
      visible: !isEmptyDiagram(state) && !isInlineIcon,
    },
    {
      name: "addImageToRow",
      tooltip: t("Add image to row"),
      icon: <PlusIcon />,
      visible:
        !isEmptyDiagram(state) &&
        !isInlineIcon &&
        !isLeftAligned(state) &&
        !isRightAligned(state) &&
        !isFullWidthAligned(state),
    },
    {
      name: "moveImageInRow",
      tooltip: t("Move left"),
      icon: <ArrowLeftIcon />,
      attrs: { direction: -1 },
      visible: isInCenteredRow && !isEmptyDiagram(state) && !isInlineIcon,
      disabled: rowIndex <= 0,
    },
    {
      name: "moveImageInRow",
      tooltip: t("Move right"),
      icon: <ArrowRightIcon />,
      attrs: { direction: 1 },
      visible: isInCenteredRow && !isEmptyDiagram(state) && !isInlineIcon,
      disabled: !centeredRow || rowIndex >= centeredRow.length - 1,
    },
    {
      name: "separator",
      visible: !isInlineIcon,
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
