import type { Commit } from '../src/types';

type Lane = { hash: string; color: number };
export type Edge = { from: number; to: number; color: number };
export type GraphRow = { lane: number; laneCount: number; color: number; above: Edge[]; below: Edge[] };

// Keep a snapshot if it is also part of ordinary history or explicitly opened by SHA.
export function visibleHistory(commits: Commit[], branches: ReadonlyMap<string, unknown>, target?: string) {
  if (!commits.some(c => c.historyKind === 'stashSnapshot')) return commits;
  const snapshots = new Set(commits.filter(c => c.historyKind === 'stashSnapshot').map(c => c.hash));
  const needed = new Set<string>();
  return commits.filter(c => {
    if (snapshots.has(c.hash) && !c.refs && !branches.has(c.hash) && c.hash !== target && !needed.has(c.hash)) return false;
    const parents = c.historyKind === 'stash' ? c.parents.slice(0, 1) : c.parents;
    for (const parent of parents) if (snapshots.has(parent)) needed.add(parent);
    return true;
  });
}

export function layout(commits: Commit[]) {
  const lanes: Lane[] = [];
  let stashLanes: Lane[] = [];
  let nextColor = 0;
  let width = 1;
  const rows: GraphRow[] = commits.map((commit) => {
    const before = [...lanes];
    const incoming = lanes.findIndex(entry => entry.hash === commit.hash);
    const stash = commit.historyKind === 'stash';
    // The next ordinary tip may start at before.length, including the stash base.
    const sideStart = before.length + 1;
    const lane = stash ? sideStart + stashLanes.length : incoming < 0 ? lanes.length : incoming;
    const color = incoming < 0 ? nextColor++ : lanes[incoming].color;
    if (incoming >= 0) lanes.splice(incoming, 1);

    const above = before.map((entry, index) => ({ from: index, to: index === incoming ? lane : index, color: entry.color }));
    const below: Edge[] = [];
    if (!stash) {
      let insert = lane;
      commit.parents.forEach((hash, index) => {
        if (!lanes.some(entry => entry.hash === hash)) {
          lanes.splice(insert++, 0, { hash, color: index === 0 ? color : nextColor++ });
        }
      });
      for (const hash of commit.parents) {
        const to = lanes.findIndex(entry => entry.hash === hash);
        below.push({ from: lane, to, color: lanes[to].color });
      }
    }
    before.forEach((entry, index) => {
      if (index !== incoming) below.push({ from: index, to: lanes.findIndex(l => l.hash === entry.hash), color: entry.color });
    });

    // Stash tracks run outside the ordinary graph until they meet the saved base.
    // Several stashes on the same base can share the rest of the track.
    const remaining: Lane[] = [];
    const sideEnd = lanes.length + 1;
    stashLanes.forEach((entry, index) => {
      const from = sideStart + index;
      if (entry.hash === commit.hash) {
        above.push({ from, to: lane, color: entry.color });
      } else {
        above.push({ from, to: from, color: entry.color });
        below.push({ from, to: sideEnd + remaining.length, color: entry.color });
        remaining.push(entry);
      }
    });
    if (stash && commit.parents[0]) {
      const base = commit.parents[0];
      let index = remaining.findIndex(entry => entry.hash === base);
      if (index < 0) index = remaining.push({ hash: base, color }) - 1;
      below.push({ from: lane, to: sideEnd + index, color });
    }
    const laneCount = Math.max(lane + 1, before.length, lanes.length,
      stashLanes.length ? sideStart + stashLanes.length : 0,
      remaining.length ? sideEnd + remaining.length : 0);
    stashLanes = remaining;
    width = Math.max(width, laneCount);
    return { lane, laneCount, color, above, below };
  });
  return { rows, width };
}
