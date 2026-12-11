import type { RepositoryInfo } from '../src/types';
import type { MenuItem } from './menu';

export function comparisonActions(info: RepositoryInfo | undefined, target: string, ref: string | undefined,
  compare: (base: string, target: string) => void, chooseBase: (target: string) => void): MenuItem[] {
  const targetKey = ref ?? target;
  const current = info?.branch ? 'refs/heads/' + info.branch : info?.head;
  const upstream = ref?.startsWith('refs/heads/') ? info?.localUpstreams[ref.slice('refs/heads/'.length)] : undefined;
  return [
    { label: 'Compare with current branch', disabled: !current || !info?.head || targetKey === current || (!ref && target === info.head),
      run: () => { if (current) compare(current, targetKey); } },
    ...(upstream ? [{ label: 'Compare with upstream', disabled: !info?.branchTips[upstream], run: () => compare(upstream, targetKey) }] : []),
    { label: 'Compare with…', run: () => chooseBase(targetKey) },
  ];
}
