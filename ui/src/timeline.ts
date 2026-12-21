/** First entry strictly after value in a nondecreasing playback timeline. */
export function upperBound<K extends string>(items: readonly Record<K, number>[], key: K, value: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (items[mid][key] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
