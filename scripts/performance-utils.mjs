/** Sum sampled RSS (KiB) for just this Electron instance and its helpers. */
export function treeRss(snapshot, pid) {
  const children = new Map();
  const memory = new Map();
  for (const row of snapshot.trim().split('\n')) {
    const [id, parent, rss] = row.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(rss)) throw new Error('Invalid ps sample');
    memory.set(id, rss);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
  }
  const pending = [pid];
  let total = 0;
  while (pending.length) {
    const id = pending.pop();
    total += memory.get(id) ?? 0;
    pending.push(...(children.get(id) ?? []));
  }
  return total;
}

export function fixtureBlock(marker) {
  const line = `${marker} Awapi Editor performance fixture: plain text with multiple words.`;
  return `${line.padEnd(99, 'x')}\n`.repeat(10_000);
}
