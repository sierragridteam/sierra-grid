/**
 * A bound on reading older pages by itself.
 *
 * `<sierra-load-more>` asks for the next page whenever its end marker is near
 * view. A list that is not rendered (`display: none`, as a list is on a phone
 * while one of its entries is open) measures as a box at the top of the page,
 * which is "in view": each page that arrived asked for the next, without end.
 * So the page decides, not the marker: nothing is read by itself while the
 * list is not shown, and no more than `AUTO_LOADS_MAX` pages in a row are read
 * without the reader scrolling or asking.
 */
export const AUTO_LOADS_MAX = 5;

export function autoLoad(max = AUTO_LOADS_MAX) {
  let run = 0;
  return {
    /** Whether this request may go out. A click always may, and starts the count again. */
    take(manual: boolean, listShown: boolean): boolean {
      if (manual) { run = 0; return true; }
      if (!listShown || run >= max) return false;
      run += 1;
      return true;
    },
    /** The reader scrolled: reading by itself may go on. True when it had stopped. */
    scrolled(): boolean { const was = run >= max; run = 0; return was; },
    /** The bound is reached: only a click or a scroll reads further. */
    get spent(): boolean { return run >= max; },
  };
}

/** Whether an element is rendered at all (not `display: none`, nor inside something that is). */
export const isShown = (el: Element | null | undefined): boolean => !!el && el.getClientRects().length > 0;
