import { git, withRepositoryWrite } from './git';
import { repositoryInfo } from './operations';
import { withAutoStash } from './autoStash';
import { modifiedSubmodules, updateCheckoutSubmodules, withPreservedSubmoduleIndex } from './submodules';

export async function referenceForDeletion(root: string, ref: string, tip: string) {
  const info = await repositoryInfo(root);
  const remote = info.remoteBranches.find(entry => `refs/remotes/${entry.remote}/${entry.branch}` === ref);
  const tag = ref.startsWith('refs/tags/') && Object.hasOwn(info.tags, ref.slice(10));
  if (!remote && !tag) throw new Error('Choose an existing remote branch or tag.');
  const actual = remote ? info.branchTips[ref] : info.tags[ref.slice(10)];
  if (actual !== tip) throw new Error('The reference moved. Refresh and try again.');
  const oid = (await git(root, ['show-ref', '--verify', '--hash', ref])).trim();
  return { ref, tip, oid, remote };
}

export function deleteReference(root: string, target: Awaited<ReturnType<typeof referenceForDeletion>>) {
  return withRepositoryWrite(root, async () => {
    const current = await referenceForDeletion(root, target.ref, target.tip);
    if (current.oid !== target.oid) throw new Error('The reference moved. Refresh and try again.');
    if (target.remote) {
      const destination = 'refs/heads/' + target.remote.branch;
      // A lease prevents deleting work pushed since our last fetch, including
      // changes made while the confirmation dialog was open.
      await git(root, ['push', `--force-with-lease=${destination}:${target.oid}`, '--', target.remote.remote, ':' + destination], undefined, 120_000);
    } else {
      await git(root, ['update-ref', '-d', target.ref, target.oid]);
    }
  });
}

export function checkoutTag(root: string, ref: string, tip: string, autoStash: boolean) {
  return withRepositoryWrite(root, async () => {
    const info = await repositoryInfo(root);
    if (!ref.startsWith('refs/tags/') || !Object.hasOwn(info.tags, ref.slice(10)) || info.tags[ref.slice(10)] !== tip) {
      throw new Error('The tag moved. Refresh and try again.');
    }
    const preserved = autoStash ? await modifiedSubmodules(root) : new Set<string>();
    await withPreservedSubmoduleIndex(root, preserved, async () => {
      const checkout = () => git(root, ['switch', '--detach', '--no-recurse-submodules', tip]);
      if (autoStash) await withAutoStash(root, 'Check out tag', checkout, true);
      else await checkout();
    });
    await updateCheckoutSubmodules(root, preserved);
  });
}
