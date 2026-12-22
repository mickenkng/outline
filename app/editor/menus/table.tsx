import {
  AlignCenterIcon,
  AlignFullWidthIcon,
  AlignLeftIcon,
  AlignRightIcon,
  DownloadIcon,
  TableColumnsDistributeIcon,
  TrashIcon,
} from "outline-icons";
import { isNodeActive } from "@shared/editor/queries/isNodeActive";
import { getAlignmentSetForSelectedCells } from "@shared/editor/queries/table";
import { t } from "i18next";
import type { MenuItem, SelectionContext } from "@shared/editor/types";
import { TableLayout } from "@shared/editor/types";

/**
 * Returns menu items for the table selection toolbar (full table selected).
 *
 * @param ctx - the current selection context.
 * @returns an array of menu items.
 */
export default function tableMenuItems(ctx: SelectionContext): MenuItem[] {
  if (ctx.readOnly) {
    return [];
  }
  const { schema, state } = ctx;

  const isFullWidth = isNodeActive(schema.nodes.table, {
    layout: TableLayout.fullWidth,
  })(state);

  const tableAlignments = getAlignmentSetForSelectedCells(state);
  const isAlignment = (alignment: string) =>
    tableAlignments.size === 1 && tableAlignments.has(alignment);

  return [
    {
      name: "setTableAttr",
      label: isFullWidth ? t("Default width") : t("Full width"),
      icon: <AlignFullWidthIcon />,
      attrs: isFullWidth ? { layout: null } : { layout: TableLayout.fullWidth },
      visible: !ctx.isInNotice,
    },
    {
      name: "distributeColumns",
      label: t("Distribute columns"),
      icon: <TableColumnsDistributeIcon />,
    },
    {
      label: t("Align"),
      icon: <AlignCenterIcon />,
      children: [
        {
          name: "setCellAlignment",
          label: t("Align left"),
          icon: <AlignLeftIcon />,
          attrs: { alignment: "left" },
          active: () => isAlignment("left"),
        },
        {
          name: "setCellAlignment",
          label: t("Align center"),
          icon: <AlignCenterIcon />,
          attrs: { alignment: "center" },
          active: () => isAlignment("center"),
        },
        {
          name: "setCellAlignment",
          label: t("Align right"),
          icon: <AlignRightIcon />,
          attrs: { alignment: "right" },
          active: () => isAlignment("right"),
        },
      ],
    },
    {
      name: "separator",
    },
    {
      name: "exportTable",
      label: t("Export as CSV"),
      attrs: { format: "csv", fileName: `${window.document.title}.csv` },
      icon: <DownloadIcon />,
    },
    {
      name: "separator",
    },
    {
      name: "deleteTable",
      label: t("Delete table"),
      dangerous: true,
      icon: <TrashIcon />,
    },
  ];
}
