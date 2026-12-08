import type { Commit } from '../src/types';

type Lane = { hash: string; color: number };
export type Edge = { from: number; to: number; color: number };
export type GraphRow = { lane: number; laneCount: number; color: number; above: Edge[]; below: Edge[] };

export function layout(commits: Commit[]) {
  let lanes: Lane[] = [];
  let nextColor = 0;
  let width = 1;
  const rows: GraphRow[] = commits.map((commit) => {
    const before = [...lanes];
    let lane = lanes.findIndex((entry) => entry.hash === commit.hash);
    if (lane < 0) {
      lane = lanes.length;
      lanes.push({ hash: commit.hash, color: nextColor++ });
    }
    const color = lanes[lane].color;
    lanes.splice(lane, 1);
    let insert = lane;
    commit.parents.forEach((hash, index) => {
      if (!lanes.some((entry) => entry.hash === hash)) {
        lanes.splice(insert++, 0, { hash, color: index === 0 ? color : nextColor++ });
      }
    });
    const laneCount = Math.max(before.length, lane + 1, lanes.length);
    width = Math.max(width, laneCount);
    const above = before.map((entry, index) => ({ from: index, to: index, color: entry.color }));
    const below: Edge[] = [];
    before.forEach((entry, index) => {
      if (index !== lane)
        below.push({ from: index, to: lanes.findIndex((l) => l.hash === entry.hash), color: entry.color });
    });
    for (const hash of commit.parents) {
      const to = lanes.findIndex((entry) => entry.hash === hash);
      below.push({ from: lane, to, color: lanes[to].color });
    }
    return { lane, laneCount, color, above, below };
  });
  return { rows, width };
}
