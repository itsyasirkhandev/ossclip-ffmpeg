export const splitRecentPath = (path: string, tailSegments = 3): { head: string; tail: string } => {
  const segments = path.split("/");
  // A leading "/" yields an empty first segment; it belongs to the head, and
  // a path with no head at all (a bare name) must still render its tail.
  if (segments.length <= tailSegments) return { head: "", tail: path };
  const cut = segments.length - tailSegments;
  return { head: segments.slice(0, cut).join("/") || "/", tail: segments.slice(cut).join("/") };
};

/**
 * Whether a scroll region has more below the fold — i.e. whether the "there
 * is more" fade should be on. The 1px slack absorbs sub-pixel clientHeight
 * on fractional-DPI displays, where an at-the-end list reports a scrollTop
 * a hair short of scrollHeight and would otherwise fade forever.
 */
export const isScrollContinuable = (m: {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}): boolean => m.scrollTop + m.clientHeight < m.scrollHeight - 1;

/**
 * Where arrow-key focus lands, clamped rather than wrapped: wrapping from the
 * last row back to the first in a scroll list reads as a scroll jump, not as
 * navigation. Returns `current` unchanged when the move would leave the list.
 */
export const nextRowIndex = (current: number, delta: number, count: number): number => {
  if (count <= 0) return -1;
  return Math.max(0, Math.min(count - 1, current + delta));
};
