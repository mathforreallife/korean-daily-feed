// Where the word card goes: under the tapped word, or above it when there is
// no room below; when neither fits, as low as it can while fully on screen.
// Pure, for tests. The card is measured after it renders (WordPopover), so the
// real height decides, not a guess; the iPhone's safe areas count as off screen.

export interface PopoverAnchor {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PopoverViewport {
  width: number;
  height: number;
  /** Safe-area insets (iPhone notch / home bar), in px. Default 0. */
  insetTop?: number;
  insetBottom?: number;
}

const WIDTH = 300;
const GUTTER = 16;
const GAP = 8;
/** Used until the card has been measured. */
export const EST_HEIGHT = 260;

export function popoverPosition(
  anchor: PopoverAnchor,
  viewport: PopoverViewport,
  height: number = EST_HEIGHT,
): { left: number; width: number; top?: number; bottom?: number } {
  const width = Math.min(WIDTH, viewport.width - GUTTER * 2);
  const centre = (anchor.left + anchor.right) / 2;
  const left = Math.round(Math.min(Math.max(centre - width / 2, GUTTER), viewport.width - GUTTER - width));
  const minTop = GUTTER + (viewport.insetTop ?? 0);
  const maxBottom = viewport.height - GUTTER - (viewport.insetBottom ?? 0);
  const below = anchor.bottom + GAP;
  if (below + height <= maxBottom) return { left, width, top: Math.round(below) };
  if (anchor.top - GAP - height >= minTop) return { left, width, bottom: Math.round(viewport.height - anchor.top + GAP) };
  // Neither side has room: keep the whole card on screen (it may cover the word).
  return { left, width, top: Math.round(Math.max(minTop, maxBottom - height)) };
}
