import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const reset = args.includes('--reset');
const directoryIndex = args.indexOf('--directory');
if (directoryIndex >= 0 && !args[directoryIndex + 1]) throw new Error('Choose a directory after --directory.');
const destination = resolve(directoryIndex >= 0 ? args[directoryIndex + 1] : join(project, '.hunkmunk-demo'));
const marker = 'hunkmunk-sample-v1';
const remoteMarker = 'hunkmunk-sample-remotes-v2';
const remotePath = '.git/hunkmunk-origin.git';

const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
env.GIT_CONFIG_NOSYSTEM = '1';

function runGit(cwd, ...args) {
  return execFileSync('git', [
    '-c', 'user.name=Hunkmunk Demo', '-c', 'user.email=demo@example.invalid', ...args,
  ], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

async function prepareRemote(directory) {
  const git = (...args) => runGit(directory, ...args);
  const markerPath = join(directory, '.git', remoteMarker);
  if (await readFile(markerPath, 'utf8').catch(() => '') === remoteMarker) return;
  const branches = git('for-each-ref', '--format=%(refname:short) %(upstream)', 'refs/heads').split('\n');
  const expectedBranches = ['main ', 'feature/checklist '];
  // An older sample can have its own remotes, tracking configuration, or renamed branches.
  if (git('remote').trim() || !expectedBranches.every(name => branches.includes(name)) ||
      await lstat(join(directory, remotePath)).catch(() => undefined)) {
    console.log('Keeping your existing sample configuration. Move .hunkmunk-demo aside to try the new remote walkthrough.');
    return;
  }

  const temp = await mkdtemp(join(tmpdir(), 'hunkmunk-sample-peer-'));
  try {
    git('init', '--bare', '--initial-branch=main', '--template=', remotePath);
    git('remote', 'add', 'origin', remotePath);
    git('push', '--set-upstream', 'origin', 'main', 'feature/checklist');
    // The peer stands in for a collaborator. All transfers stay on the local filesystem.
    const peer = join(temp, 'peer');
    runGit(temp, 'clone', '--template=', join(directory, remotePath), peer);
    runGit(peer, 'switch', 'feature/checklist');
    await writeFile(join(peer, 'map key.md'), '# Map key\n\nA triangle marks a survey station.\n');
    runGit(peer, 'add', 'map key.md');
    runGit(peer, 'commit', '-m', 'Add map symbols to the field checklist');
    runGit(peer, 'push', 'origin', 'feature/checklist');
    runGit(peer, 'push', 'origin', 'HEAD:refs/heads/survey/river');
    // Show the remote-only branch immediately and leave an incoming commit for Fetch.
    git('fetch', 'origin', 'refs/heads/survey/river:refs/remotes/origin/survey/river');
    const localConfig = git('config', '--local', '--name-only', '--list').split('\n');
    if (!localConfig.includes('user.name')) git('config', '--local', 'user.name', 'Hunkmunk Demo');
    if (!localConfig.includes('user.email')) git('config', '--local', 'user.email', 'demo@example.invalid');
    await writeFile(markerPath, remoteMarker);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function existingSample() {
  const stat = await lstat(destination).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!stat) return false;

  if (stat.isDirectory()) {
    const contents = await readFile(join(destination, '.git', marker), 'utf8').catch(() => undefined);
    if (contents === marker) return true;
  }
  throw new Error('Move the existing .hunkmunk-demo aside before generating the sample.');
}

async function generate() {
  if (await existingSample()) {
    if (reset) await rm(destination, { recursive: true, force: true });
    else {
      await prepareRemote(destination);
      console.log('Opening existing sample repository:', destination);
      return;
    }
  }

  const directory = await mkdtemp(join(dirname(destination), '.hunkmunk-demo-build-'));
  const git = (...args) => runGit(directory, ...args);
  try {
    git('init', '--quiet', '--initial-branch=main', '--template=');
    const guide = join(directory, 'guide.md');
    await writeFile(guide, '# Field notes\n\nRecord observations here.\n');
    await mkdir(join(directory, 'archive'));
    await writeFile(join(directory, 'archive', 'draft.txt'), 'Draft field report\n');
    git('add', '.');
    git('commit', '-m', 'Start the field guide');
    git('switch', '-c', 'feature/checklist');
    await writeFile(join(directory, 'checklist.md'), '# Packing list\n\n- Notebook\n- Compass\n');
    git('add', '.');
    git('commit', '-m', 'Add a field checklist');
    git('switch', 'main');
    await writeFile(guide, '# Field notes\n\nRecord observations and the location.\n');
    git('add', 'guide.md');
    git('commit', '-m', 'Document the location of each observation');
    git('merge', '--no-ff', 'feature/checklist', '-m', 'Merge the field checklist');
    await writeFile(guide, '# Field notes\n\nRecord observations and GPS coordinates.\n');
    git('add', 'guide.md');
    await writeFile(guide, '# Field notes\n\nRecord observations and GPS coordinates.\nInclude the local weather.\n');
    await writeFile(join(directory, 'trip notes.txt'), 'Trail conditions: clear\n');
    await unlink(join(directory, 'archive', 'draft.txt'));
    await prepareRemote(directory);
    await writeFile(join(directory, '.git', marker), marker);
    await rename(directory, destination);
    console.log('Created sample repository:', destination);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await generate();
