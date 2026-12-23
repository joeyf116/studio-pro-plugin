export type BarRange = { from: number; to: number };

export function shiftRange({ from, to }: BarRange, total: number, direction: -1 | 1) {
  const width = to - from + 1;
  if (from < 1 || width < 1 || to > total) return null;
  const start = from + direction * width;
  if (start < 1 || start + width - 1 > total) return null;
  return { from: start, to: start + width - 1 };
}

export function sections(bars: readonly { section?: { text?: string; marker?: string } | null }[]) {
  const ranges: (BarRange & { name: string })[] = [];
  bars.forEach(({ section }, i) => {
    const name = section?.text || section?.marker;
    if (!name) return;
    if (ranges.length) ranges[ranges.length - 1].to = i;
    ranges.push({ name, from: i + 1, to: bars.length });
  });
  return ranges;
}
