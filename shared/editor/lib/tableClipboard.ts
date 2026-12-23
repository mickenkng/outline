import { mix, parseToRgb, readableColor, transparentize } from "polished";
import type { DefaultTheme } from "styled-components";
import { light } from "../../styles/theme";
import {
  cellBackgroundPresets,
  findPreset,
  highlightPresets,
  textColorPresets,
  validateColorHex,
} from "../../utils/color";

/** Resolved solid colors and typography applied inline to copied table HTML. */
export interface TableClipboardTheme {
  isDark: boolean;
  background: string;
  text: string;
  textSecondary: string;
  border: string;
  headerBackground: string;
  headerText: string;
  link: string;
  codeBackground: string;
  codeBorder: string;
  codeColor: string;
  fontFamily: string;
  fontFamilyMono: string;
}

const WHITE = "#ffffff";
const BLACK = "#000000";

/**
 * Resolves a CSS color (including alpha-channel hex, rgb/rgba, or hsl) into a
 * solid 6-digit lowercase hex string by alpha-compositing it over a solid
 * background color. External apps such as Excel, Word, and Outlook reliably
 * support 6-digit hex but ignore CSS variables, gradients, and 8-digit hex.
 *
 * @param foreground the foreground CSS color to resolve.
 * @param background the opaque backdrop CSS color.
 * @returns a solid 6-digit lowercase hex color string.
 */
export function compositeOver(foreground: string, background: string): string {
  try {
    const fg = parseToRgb(foreground);
    const bg = parseToRgb(background);
    const alpha = "alpha" in fg ? fg.alpha : 1;

    if (alpha >= 1) {
      return rgbToSixDigitHex(fg.red, fg.green, fg.blue);
    }

    const red = Math.round(fg.red * alpha + bg.red * (1 - alpha));
    const green = Math.round(fg.green * alpha + bg.green * (1 - alpha));
    const blue = Math.round(fg.blue * alpha + bg.blue * (1 - alpha));
    return rgbToSixDigitHex(red, green, blue);
  } catch {
    return background;
  }
}

/**
 * Resolves the active editor theme into solid inline-safe colors matching the
 * table styles defined in `shared/editor/components/Styles.ts`.
 *
 * @param theme the active styled-components theme, falling back to light.
 * @returns resolved table clipboard colors and fonts.
 */
export function resolveTableClipboardTheme(
  theme?: Partial<DefaultTheme>
): TableClipboardTheme {
  const active = theme ?? light;
  const rawBackground = active.background ?? light.background;
  const rawDivider = active.divider ?? light.divider;
  const rawText = active.text ?? light.text;
  const rawTextSecondary = active.textSecondary ?? light.textSecondary;
  const rawLink = active.link ?? light.link;
  const rawCodeBackground = active.codeBackground ?? light.codeBackground;
  const rawCodeBorder = active.codeBorder ?? light.codeBorder;
  const rawCodeKeyword = active.codeKeyword ?? light.codeKeyword;

  const pageBackground = compositeOver(rawBackground, WHITE);
  const isDark = !!active.isDark;
  const rawTableBackground = isDark
    ? mix(
        0.55,
        active.backgroundSecondary ?? light.backgroundSecondary,
        rawBackground
      )
    : rawBackground;
  const rawBorder = isDark
    ? mix(0.5, active.slate ?? light.slate, active.slateDark ?? light.slateDark)
    : rawDivider;

  const background = compositeOver(rawTableBackground, pageBackground);
  const border = compositeOver(rawBorder, background);

  // Matches `Styles.ts`: dark mode uses `backgroundTertiary` for `th`; light
  // mode overlays `transparentize(0.75, theme.divider)` on `theme.background`.
  const headerBackground = isDark
    ? compositeOver(
        active.backgroundTertiary ?? light.backgroundTertiary,
        pageBackground
      )
    : compositeOver(safeTransparentize(0.75, rawDivider), background);

  return {
    isDark,
    background,
    text: compositeOver(rawText, background),
    textSecondary: compositeOver(rawTextSecondary, background),
    border,
    headerBackground,
    headerText: compositeOver(
      isDark ? rawText : rawTextSecondary,
      headerBackground
    ),
    link: compositeOver(rawLink, background),
    codeBackground: compositeOver(rawCodeBackground, background),
    codeBorder: compositeOver(rawCodeBorder, background),
    codeColor: compositeOver(rawCodeKeyword, background),
    fontFamily: active.fontFamily ?? light.fontFamily,
    fontFamilyMono: active.fontFamilyMono ?? light.fontFamilyMono,
  };
}

/**
 * Applies explicit inline styles and legacy HTML attributes to all `<table>`
 * elements inside a serialized clipboard DOM container so that borders, header
 * shading, cell background colors, text colors, column widths, alignment, and
 * inner formatting survive pasting into external apps (Word, Excel, Google
 * Docs/Sheets, Outlook, Gmail, LibreOffice, etc.).
 *
 * Uncolored cells receive `data-bgcolor=""` so that pasting the HTML back into
 * Outline does not convert default theme or header backgrounds into explicit
 * user cell background marks.
 *
 * @param container the detached DOM container holding serialized clipboard HTML.
 * @param theme the resolved clipboard theme colors and typography.
 */
export function inlineTableClipboardStyles(
  container: HTMLElement,
  theme: TableClipboardTheme
): void {
  const tables = container.querySelectorAll("table");
  if (tables.length === 0) {
    return;
  }

  tables.forEach((table) => {
    styleTableElement(table, theme);
  });
}

/** Options controlling how pasted table HTML is normalized. */
export interface NormalizePastedTableOptions {
  /** Whether to promote the first row of headerless external tables to `<th>`. */
  promoteHeaderRow: boolean;
}

/**
 * Normalizes HTML pasted into Outline:
 * - For Outline/ProseMirror clipboard HTML (`data-pm-slice`), strips the
 *   inline `font-weight` added to `<th>` for external apps so `Bold.parseDOM`
 *   does not wrap header text in `<strong>`.
 * - For external tables (Word, Excel, Google Sheets, etc.) that contain at
 *   least two rows and no `<th>` elements at all, promotes the first row's
 *   `<td>` cells to `<th>` when pasting outside an existing table so header
 *   sorting and filtering work immediately.
 *
 * @param html the raw clipboard HTML string.
 * @param options normalization flags.
 * @returns the normalized HTML string, or the original string if unchanged.
 */
export function normalizePastedTableHTML(
  html: string,
  options: NormalizePastedTableOptions
): string {
  if (
    typeof DOMParser === "undefined" ||
    (!/<table[\s>]/i.test(html) && !/<th[\s>]/i.test(html))
  ) {
    return html;
  }

  const parsed = new DOMParser().parseFromString(html, "text/html");
  const { body } = parsed;
  let changed = false;

  if (html.includes("data-pm-slice")) {
    body.querySelectorAll("th").forEach((header) => {
      if (header.style.fontWeight) {
        header.style.removeProperty("font-weight");
        if (!header.getAttribute("style")?.trim()) {
          header.removeAttribute("style");
        }
        changed = true;
      }
    });
    return changed ? body.innerHTML : html;
  }

  if (!options.promoteHeaderRow) {
    return html;
  }

  body.querySelectorAll("table").forEach((table) => {
    const rows = Array.from(table.querySelectorAll("tr")).filter(
      (row) => row.closest("table") === table
    );
    if (rows.length < 2) {
      return;
    }

    const hasHeader = Array.from(table.querySelectorAll("th")).some(
      (cell) => cell.closest("table") === table
    );
    if (hasHeader) {
      return;
    }

    const firstRowCells = Array.from(rows[0].children).filter(
      (child): child is HTMLTableCellElement =>
        child.tagName.toLowerCase() === "td" && child.closest("table") === table
    );
    if (firstRowCells.length === 0) {
      return;
    }

    for (const td of firstRowCells) {
      const th = parsed.createElement("th");
      for (const attr of Array.from(td.attributes)) {
        th.setAttribute(attr.name, attr.value);
      }
      while (td.firstChild) {
        th.appendChild(td.firstChild);
      }
      td.replaceWith(th);
      changed = true;
    }
  });

  if (!changed) {
    return html;
  }

  const headStyles = Array.from(parsed.head.querySelectorAll("style"))
    .map((style) => style.outerHTML)
    .join("");
  return headStyles ? `${headStyles}${body.innerHTML}` : body.innerHTML;
}

function rgbToSixDigitHex(red: number, green: number, blue: number): string {
  const clamp = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${clamp(red)}${clamp(green)}${clamp(blue)}`;
}

function safeTransparentize(amount: number, color: string): string {
  try {
    return transparentize(amount, color);
  } catch {
    return color;
  }
}

function parseColwidthTotal(rawColwidth: string | null): number | null {
  if (!rawColwidth || !/^\d+(,\d+)*$/.test(rawColwidth)) {
    return null;
  }
  const widths = rawColwidth.split(",").map(Number);
  if (widths.some((width) => !Number.isFinite(width) || width <= 0)) {
    return null;
  }
  return widths.reduce((sum, width) => sum + width, 0);
}

function styleTableElement(
  table: HTMLTableElement,
  theme: TableClipboardTheme
): void {
  const cells = Array.from(table.querySelectorAll("th, td")).filter(
    (cell): cell is HTMLTableCellElement => cell.closest("table") === table
  );
  const hasExplicitWidths = cells.some(
    (cell) => parseColwidthTotal(cell.getAttribute("data-colwidth")) !== null
  );

  table.setAttribute("border", "1");
  table.setAttribute("cellspacing", "0");
  table.setAttribute("cellpadding", "0");

  table.style.borderCollapse = "collapse";
  table.style.borderSpacing = "0";
  table.style.border = `1px solid ${theme.border}`;
  table.style.backgroundColor = theme.background;
  table.style.color = theme.text;
  table.style.fontFamily = theme.fontFamily;
  table.style.boxSizing = "border-box";
  if (!hasExplicitWidths && !table.style.width) {
    table.style.width = "100%";
  }

  for (const cell of cells) {
    styleTableCell(cell, theme);
  }
}

function styleTableCell(
  cell: HTMLTableCellElement,
  theme: TableClipboardTheme
): void {
  const isHeader = cell.tagName.toLowerCase() === "th";
  const rawBg = cell.getAttribute("data-bgcolor");
  const presetBg = rawBg ? findPreset(cellBackgroundPresets, rawBg) : undefined;
  const hasCustomHexBg =
    !presetBg && typeof rawBg === "string" && validateColorHex(rawBg);
  const hasCustomBg = Boolean(presetBg || hasCustomHexBg);

  let solidBg: string;
  let textColor: string;

  if (presetBg) {
    // Theme presets are designed to pair with the active theme's text color.
    solidBg = compositeOver(
      theme.isDark ? presetBg.dark : presetBg.light,
      theme.background
    );
    textColor = theme.text;
  } else if (hasCustomHexBg && rawBg) {
    solidBg = compositeOver(rawBg, theme.background);

    // Match Outline's `setCellAttrs` contrast calculation against the cell color.
    const readable = safeReadableColor(rawBg);
    textColor = compositeOver(readable, solidBg);
  } else {
    // Empty `data-bgcolor` prevents `getCellAttrs` from reading the inlined
    // default theme/header background back as a user-applied background mark.
    cell.setAttribute("data-bgcolor", "");
    solidBg = isHeader ? theme.headerBackground : theme.background;
    textColor = isHeader ? theme.headerText : theme.text;
  }

  const existingAlign = cell.style.textAlign;
  const textAlign =
    existingAlign === "center" || existingAlign === "right"
      ? existingAlign
      : "left";

  // Remove CSS custom properties that external apps do not understand.
  cell.style.removeProperty("--cell-bg-color");
  cell.style.removeProperty("--cell-text-color");

  cell.style.backgroundColor = solidBg;
  cell.style.color = textColor;
  cell.style.border = `1px solid ${theme.border}`;
  cell.style.padding = "4px 8px";
  cell.style.verticalAlign = "top";
  cell.style.textAlign = textAlign;
  cell.style.fontWeight = isHeader ? "600" : "normal";
  cell.style.boxSizing = "border-box";

  cell.setAttribute("bgcolor", solidBg);
  cell.setAttribute("valign", "top");
  if (textAlign !== "left") {
    cell.setAttribute("align", textAlign);
  }

  const totalWidth = parseColwidthTotal(cell.getAttribute("data-colwidth"));
  if (totalWidth !== null) {
    cell.style.width = `${totalWidth}px`;
    cell.style.minWidth = `${totalWidth}px`;
  }

  styleCellInnerContent(cell, {
    solidBg,
    textColor,
    hasCustomBg,
    theme,
  });
}

function safeReadableColor(color: string): string {
  try {
    return readableColor(color, BLACK, WHITE);
  } catch {
    return BLACK;
  }
}

interface CellInnerStyleContext {
  solidBg: string;
  textColor: string;
  hasCustomBg: boolean;
  theme: TableClipboardTheme;
}

function styleCellInnerContent(
  cell: HTMLTableCellElement,
  context: CellInnerStyleContext
): void {
  const { solidBg, textColor, hasCustomBg, theme } = context;

  const paragraphs = cell.querySelectorAll("p");
  paragraphs.forEach((paragraph) => {
    if (paragraph.closest("td, th") !== cell) {
      return;
    }
    const previousIsParagraph =
      paragraph.previousElementSibling?.tagName.toLowerCase() === "p";
    paragraph.style.margin = previousIsParagraph ? "4px 0 0 0" : "0";
    paragraph.style.padding = "0";
    paragraph.style.color = textColor;
  });

  const highlights = cell.querySelectorAll("mark");
  highlights.forEach((mark) => {
    if (mark.closest("td, th") !== cell) {
      return;
    }
    const preset = findPreset(
      highlightPresets,
      mark.getAttribute("data-color") ?? ""
    );
    if (preset) {
      const solidMarkBg = compositeOver(
        theme.isDark ? preset.dark : preset.light,
        solidBg
      );
      mark.style.backgroundColor = solidMarkBg;
      mark.style.color = theme.text;
      return;
    }
    const rawMarkBg = mark.style.backgroundColor;
    if (rawMarkBg) {
      const solidMarkBg = compositeOver(rawMarkBg, solidBg);
      mark.style.backgroundColor = solidMarkBg;
      mark.style.color = compositeOver(
        safeReadableColor(solidMarkBg),
        solidMarkBg
      );
    }
  });

  const textColorSpans = cell.querySelectorAll<HTMLElement>(
    "span[data-text-color]"
  );
  textColorSpans.forEach((span) => {
    if (span.closest("td, th") !== cell) {
      return;
    }
    const preset = findPreset(
      textColorPresets,
      span.getAttribute("data-text-color") ?? ""
    );
    if (preset) {
      span.style.color = compositeOver(
        theme.isDark ? preset.dark : preset.light,
        solidBg
      );
    }
  });

  const codeElements = cell.querySelectorAll("code");
  codeElements.forEach((code) => {
    if (code.closest("td, th") !== cell || code.closest("pre")) {
      return;
    }
    code.style.fontFamily = theme.fontFamilyMono;
    code.style.backgroundColor = theme.codeBackground;
    code.style.color = theme.codeColor;
    code.style.border = `1px solid ${theme.codeBorder}`;
    code.style.borderRadius = "3px";
    code.style.padding = "1px 4px";
    code.style.fontSize = "90%";
  });

  const links = cell.querySelectorAll("a");
  links.forEach((link) => {
    if (link.closest("td, th") !== cell) {
      return;
    }
    link.style.color = hasCustomBg ? textColor : theme.link;
    link.style.textDecoration = "underline";
  });
}
