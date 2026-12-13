import { git } from './git';
import type { DirectUpstream } from './types';

// gh pr checkout can use a fork URL as branch.<name>.remote without adding
// a named remote or fetch refspec. Git's %(upstream) is empty in that case.
export async function directBranchUpstreams(root: string): Promise<Map<string, DirectUpstream>> {
  const text = await git(root, ['config', '--null', '--get-regexp', '^branch\..*\.(remote|merge|pushremote)$']).catch(() => '');
  const branches = new Map<string, Record<string, string[]>>();
  for (const row of text.split('\0').filter(Boolean)) {
    const separator = row.indexOf('\n');
    const match = /^branch\.(.*)\.(remote|merge|pushremote)$/.exec(row.slice(0, separator));
    if (!match) continue;
    const values = branches.get(match[1]) ?? Object.create(null) as Record<string, string[]>;
    (values[match[2]] ??= []).push(row.slice(separator + 1));
    branches.set(match[1], values);
  }
  const result = new Map<string, DirectUpstream>();
  for (const [branch, values] of branches) {
    const remote = values.remote?.at(-1);
    const remoteRef = values.merge?.[0];
    if (remote && remote !== '.' && values.merge?.length === 1 && remoteRef?.startsWith('refs/heads/')) {
      result.set(branch, { remote, remoteRef, pushRemote: values.pushremote?.at(-1) });
    }
  }
  return result;
}
