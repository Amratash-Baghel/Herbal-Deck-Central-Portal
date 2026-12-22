/**
 * Interaction timings as native User Timing entries: visible in the browser's
 * Performance panel and through `performance.getEntriesByType("measure")`.
 * Nothing is sent anywhere and names never carry ids or content.
 */
export function perfStart(mark: string) {
  performance.mark(mark);
}

/** Measures from `mark` to the next frame. No-op when the mark isn't set; `last` clears it. */
export function perfEnd(measure: string, mark: string, last = true) {
  if (!performance.getEntriesByName(mark, "mark").length) return;
  requestAnimationFrame(() => {
    try {
      performance.measure(measure, mark);
      if (last) performance.clearMarks(mark);
    } catch {
      // The mark was cleared meanwhile: the interaction was superseded.
    }
  });
}
