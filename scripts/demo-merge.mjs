import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMergeResolution } from '../src/resolveMerge.ts';

const project = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const reset = args.includes('--reset');
const directoryIndex = args.indexOf('--directory');
if (directoryIndex >= 0 && !args[directoryIndex + 1]) throw new Error('Choose a directory after --directory.');
const destination = resolve(directoryIndex >= 0 ? args[directoryIndex + 1] : join(project, '.hunkmunk-merge-demo'));
const marker = 'hunkmunk-merge-walkthrough-v1';
const branch = 'feature/merge-demo';
const modulePath = 'modules/widget';
const cleanModule = 'modules/clean-update';
const missingModule = 'modules/restore-checkout';
const removedModule = 'modules/removed-module';
const addedModule = 'modules/new-module';
const integrationContents = (title, footer) => `title = ${title}\n` +
  Array.from({ length: 15 }, (_, i) => `shared integration setting ${i + 1}\n`).join('') + `footer = ${footer}\n`;

// Isolate this generated playground from global hooks, signing, and Git env overrides.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
function git(cwd, ...argv) {
  return execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'user.name=Hunkmunk Demo',
    '-c', 'user.email=demo@example.invalid', '-c', 'commit.gpgSign=false', ...argv],
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function configure(root) {
  git(root, 'config', 'user.name', 'Hunkmunk Demo');
  git(root, 'config', 'user.email', 'demo@example.invalid');
  git(root, 'config', 'commit.gpgSign', 'false');
  git(root, 'config', 'merge.conflictStyle', 'merge');
  git(root, 'config', 'protocol.file.allow', 'always');
  git(root, 'config', 'core.hooksPath', join(destination, '.git', 'demo-hooks'));
}
const walkthrough = `# Hunkmunk merge-conflict playground

This is a local-only exercise. All origin remotes are bare repositories inside
this sample's .git directory. No GitHub account or network access is needed.

The main repository is on ${branch}. PR setup is paused in ${modulePath}.
Its saved offline PR plan is a fixture, not a real GitHub PR.

1. Open Hunkmunk in the main repository. The PR setup paused banner should appear.
2. Click Open submodule. Resolve widget.txt using either side or a manual edit.
3. Stage the resolution and click Complete merge in the submodule.
4. Return to the main Hunkmunk tab and click Continue PR setup, then Switch and Merge.
   Review the message and description at the bottom, then click Commit submodules and continue.
5. Hunkmunk commits only the updated submodule reference, merges origin/main,
   and opens a separate conflict in integration.txt in the main repository.
   The merge also changes clean-update, restores restore-checkout, adds
   new-module, and removes removed-module without conflicts. Their M/A/D entries
   under Staged are real merge changes; they should not have extra unstaged
   modified or missing entries. A removed checkout may remain as an untracked
   directory so its files are not silently deleted; inspect it before discarding.
6. Resolve the two separate conflicts in integration.txt. Try Use left on one,
   Use right or both on the other, and Previous/Next conflict navigation.
   Save and stage the resolution, then click Complete merge.
7. Optionally push ${branch}. Accept Yes — push submodules first to exercise
   dependency pushes. Both pushes go only to the sample's local bare remotes.

To repeat the exercise, from the Hunkmunk project run:

    npm run demo:merge-conflicts -- --reset

Reset replaces this generated playground and its experiment history only.
`;

async function generate() {
  const existing = await lstat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (existing) {
    const recognized = existing.isDirectory() && !existing.isSymbolicLink() &&
      await readFile(join(destination, '.git', marker), 'utf8').catch(() => '') === marker;
    if (!recognized) throw new Error('Refusing to replace an unrecognized directory: ' + destination);
    if (!reset) {
      console.log('Keeping the existing merge walkthrough:', destination);
      console.log('Use --reset to restart this generated exercise.');
      return;
    }
    await rm(destination, { recursive: true, force: true });
  }
  await mkdir(destination, { recursive: true });
  try {
    git(destination, 'init', '-q', '--initial-branch=main', '--template=');
    await mkdir(join(destination, '.git', 'demo-hooks'));
    configure(destination);
    const source = join(destination, '.git', 'demo-widget-source');
    const childRemote = join(destination, '.git', 'demo-widget.git');
    const parentRemote = join(destination, '.git', 'demo-origin.git');
    await mkdir(source);
    git(source, 'init', '-q', '--initial-branch=release-new', '--template=');
    await writeFile(join(source, 'widget.txt'), 'title = shared base\n');
    git(source, 'add', '.'); git(source, 'commit', '-qm', 'Start the widget');
    git(source, 'switch', '-c', 'release-old');
    await writeFile(join(source, 'widget.txt'), 'title = previous release\n');
    git(source, 'commit', '-qam', 'Update widget in the previous release');
    git(source, 'switch', 'release-new');
    await writeFile(join(source, 'widget.txt'), 'title = current release\n');
    git(source, 'commit', '-qam', 'Update widget in the current release');
    git(destination, 'init', '--bare', '-q', '--initial-branch=release-new', '--template=', childRemote);
    git(source, 'remote', 'add', 'origin', childRemote);
    git(source, 'push', '-qu', 'origin', 'release-old', 'release-new');
    git(destination, 'submodule', 'add', childRemote, modulePath);
    const child = join(destination, modulePath);
    configure(child);
    // One small support remote supplies independent, non-conflicting gitlinks.
    const supportSource = join(destination, '.git', 'demo-support-source');
    const supportRemote = join(destination, '.git', 'demo-support.git');
    await mkdir(supportSource);
    git(supportSource, 'init', '-q', '--initial-branch=main', '--template=');
    await writeFile(join(supportSource, 'support.txt'), 'version one\n');
    git(supportSource, 'add', '.'); git(supportSource, 'commit', '-qm', 'Support version one');
    const firstSupport = git(supportSource, 'rev-parse', 'HEAD');
    git(supportSource, 'branch', 'version-one');
    await writeFile(join(supportSource, 'support.txt'), 'version two\n');
    git(supportSource, 'commit', '-qam', 'Support version two');
    const nextSupport = git(supportSource, 'rev-parse', 'HEAD');
    git(destination, 'init', '--bare', '-q', '--initial-branch=main', '--template=', supportRemote);
    git(supportSource, 'remote', 'add', 'origin', supportRemote);
    git(supportSource, 'push', '-qu', 'origin', 'main', 'version-one');
    for (const name of [cleanModule, missingModule, removedModule]) {
      git(destination, 'submodule', 'add', supportRemote, name);
      git(join(destination, name), 'checkout', '--detach', firstSupport);
    }
    await writeFile(join(destination, 'README.md'), walkthrough);
    await writeFile(join(destination, 'integration.txt'), integrationContents('shared base', 'shared base'));
    git(destination, 'add', '.'); git(destination, 'commit', '-qm', 'Start the integration walkthrough');
    git(destination, 'init', '--bare', '-q', '--initial-branch=main', '--template=', parentRemote);
    git(destination, 'remote', 'add', 'origin', parentRemote);
    git(destination, 'push', '-qu', 'origin', 'main');
    git(destination, 'switch', '-c', branch);
    await writeFile(join(destination, 'integration.txt'), integrationContents('feature branch', 'feature footer'));
    git(destination, 'commit', '-qam', 'Change the integration title on the feature branch');
    git(destination, 'push', '-qu', 'origin', branch);
    git(destination, 'switch', 'main');
    for (const name of [cleanModule, missingModule]) git(join(destination, name), 'checkout', '--detach', nextSupport);
    git(destination, 'submodule', 'add', supportRemote, addedModule);
    git(destination, 'rm', '-f', removedModule);
    await writeFile(join(destination, 'integration.txt'), integrationContents('main branch', 'main footer'));
    git(destination, 'add', '.');
    git(destination, 'commit', '-qm', 'Change the integration title and clean submodules on main');
    git(destination, 'push', '-q');
    // Do not leave the future addition as an untracked checkout on the PR branch.
    git(destination, 'submodule', 'deinit', '--', addedModule);
    git(destination, 'remote', 'set-head', 'origin', 'main');
    git(child, 'remote', 'set-head', 'origin', 'release-new');
    const pr = { number: 1, url: 'https://example.invalid/hunkmunk-demo/offline/pull/1', baseRefName: 'main', headRefName: branch,
      submodules: [{ path: modulePath, branch: 'release-new', source: 'origin/release-old' }] };
    const ref = 'refs/remotes/origin/' + branch;
    const tip = git(destination, 'rev-parse', ref);
    const result = await prepareMergeResolution(destination, ref, tip, 'refs/remotes/origin/main', false, () => true, pr);
    if (result?.pendingSubmodule?.path !== modulePath) throw new Error('The generated submodule merge did not pause as expected.');
    // Saved metadata remains available, but its working directory is genuinely
    // missing. Continuing setup must reconnect it without staging a deletion.
    await rm(join(destination, missingModule), { recursive: true, force: true });
    await writeFile(join(destination, '.git', marker), marker);
    console.log('Created merge-conflict walkthrough:', destination);
    console.log('Start with modules/widget → widget.txt, then Continue PR setup in the parent.');
    console.log('The parent will next conflict in integration.txt. All remotes are local.');
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

await generate();
