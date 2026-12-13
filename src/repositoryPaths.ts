import * as path from 'node:path';

// Git and VS Code can report different casing for the same Windows path.
// Keep display paths intact and use a separate key for repository identity.
export function repositoryPathKey(root: string, platform: NodeJS.Platform = process.platform): string {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  let normalized = paths.normalize(root);
  const prefix = paths.parse(normalized).root;
  while (normalized.length > prefix.length && normalized.endsWith(paths.sep)) normalized = normalized.slice(0, -1);
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function canonicalRepositoryPath(roots: string[], root: string | undefined): string | undefined {
  return root === undefined ? undefined : roots.find(candidate => repositoryPathKey(candidate) === repositoryPathKey(root));
}
