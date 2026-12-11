export interface LabelCandidate<T> {
  value: T;
  x: number;
  y: number;
  priority: number;
}

/** Choose a bounded, geographically distributed set of labels for the current viewport. */
export function mapPointLabels<T>(candidates: LabelCandidate<T>[], width: number, height: number): T[] {
  const cells = new Set<string>();
  const selected: T[] = [];
  for (const candidate of [...candidates].sort((a, b) => b.priority - a.priority)) {
    if (candidate.x < 0 || candidate.y < 0 || candidate.x > width || candidate.y > height) continue;
    const cell = `${Math.floor(candidate.x / 52)},${Math.floor(candidate.y / 26)}`;
    if (cells.has(cell)) continue;
    cells.add(cell);
    selected.push(candidate.value);
    if (selected.length === 250) break;
  }
  return selected;
}
