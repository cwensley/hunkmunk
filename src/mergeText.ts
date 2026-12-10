export type MergePart = { kind: 'context'; text: string } | {
  kind: 'conflict'; text: string; left: string; right: string;
};

/** Read Git's merge, diff3 and zdiff3 markers without normalizing line endings. */
export function parseMergeText(text: string): MergePart[] | null {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const parts: MergePart[] = [];
  let context = '';
  for (let i = 0; i < lines.length;) {
    const start = /^(<{7,})(?: |\r?$)/.exec(lines[i]);
    if (!start) { context += lines[i++]; continue; }
    if (context) { parts.push({ kind: 'context', text: context }); context = ''; }
    const from = i++, width = start[1].length;
    let left = '', right = '', phase: 'left' | 'base' | 'right' = 'left', closed = false;
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (new RegExp('^={'+ width +'}\\r?\\n?$').test(line) && phase !== 'right') { phase = 'right'; continue; }
      if (new RegExp('^\\|{'+ width +'}(?: |\\r?$)').test(line) && phase === 'left') { phase = 'base'; continue; }
      if (new RegExp('^>{'+ width +'}(?: |\\r?$)').test(line) && phase === 'right') { closed = true; i++; break; }
      if (/^(<{7,}|={7,}|>{7,}|\|{7,})(?: |\r?\n?$)/.test(line)) return null;
      if (phase === 'left') left += line;
      else if (phase === 'right') right += line;
    }
    if (!closed) return null;
    parts.push({ kind: 'conflict', text: lines.slice(from, i).join(''), left, right });
  }
  if (context) parts.push({ kind: 'context', text: context });
  return parts;
}

export function hasConflictMarkers(text: string) {
  return /^(?:<{7,}|={7,}|>{7,}|\|{7,})(?: |\r?$)/m.test(text);
}

export function chooseMergeSides(part: Extract<MergePart, { kind: 'conflict' }>, left: boolean, right: boolean) {
  return left || right ? (left ? part.left : '') + (right ? part.right : '') : part.text;
}
