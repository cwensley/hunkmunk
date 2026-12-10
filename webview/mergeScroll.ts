type ScrollPane = { scrollTop: number; scrollLeft: number };

export function createMergeScrollSync() {
  const expected = new WeakMap<ScrollPane, { top: number; left: number }>();
  return (source: ScrollPane, panes: (ScrollPane | null)[]) => {
    const previous = expected.get(source);
    if (previous && source.scrollTop === previous.top && source.scrollLeft === previous.left) return;
    expected.delete(source);
    for (const pane of panes) {
      if (!pane || pane === source) continue;
      pane.scrollTop = source.scrollTop;
      pane.scrollLeft = source.scrollLeft;
      // Remember the actual, possibly clamped position to avoid scroll feedback.
      expected.set(pane, { top: pane.scrollTop, left: pane.scrollLeft });
    }
  };
}
