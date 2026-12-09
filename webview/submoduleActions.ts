import type { Submodule } from '../src/types';
import type { MenuItem } from './menu';

export type OpenSubmodule = (path: string, newWindow?: boolean) => void;

export function submoduleActions(module: Submodule, open: OpenSubmodule): MenuItem[] {
  return [
    { label: 'Open Submodule', disabled: !module.initialized, run: () => open(module.path) },
    { label: 'Open in New Window', disabled: !module.initialized, run: () => open(module.path, true) },
  ];
}
