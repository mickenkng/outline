interface IconProps {
  /** Icon width and height in pixels. */
  size?: number;
}

/**
 * Icon representing "Break text" image layout mode (image placed vertically on
 * its own line with text only above and below).
 *
 * @param props icon size options.
 * @returns SVG icon element.
 */
export function ImageBreakTextIcon({ size = 24 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="2" rx="1" />
      <rect x="6" y="8" width="12" height="8" rx="1.5" />
      <rect x="4" y="18" width="16" height="2" rx="1" />
    </svg>
  );
}

/**
 * Icon representing "Wrap text" image layout mode (text flows alongside the
 * floated image).
 *
 * @param props icon size options.
 * @returns SVG icon element.
 */
export function ImageWrapTextIcon({ size = 24 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="2" rx="1" />
      <rect x="4" y="8" width="8" height="8" rx="1.5" />
      <rect x="14" y="8.5" width="6" height="2" rx="1" />
      <rect x="14" y="13.5" width="6" height="2" rx="1" />
      <rect x="4" y="18" width="16" height="2" rx="1" />
    </svg>
  );
}

/**
 * Icon representing an image with a drop shadow.
 *
 * @param props - icon size options.
 * @returns SVG icon element.
 */
export function ImageShadowIcon({ size = 24 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="8"
        y="8"
        width="12"
        height="12"
        rx="2"
        fill="currentColor"
        opacity="0.35"
      />
      <rect
        x="4.75"
        y="4.75"
        width="12.5"
        height="12.5"
        rx="1.75"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
