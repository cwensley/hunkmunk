import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { amendStaged, diffPreview, files, status } from '../src/git';
import type { DiffPreview } from '../src/types';

// Binary payloads make UTF-8 corruption visible without depending on an image decoder.
const original = Buffer.from([137, 80, 78, 71, 0, 255, 128]);
const indexed = Buffer.concat([original, Buffer.from([1])]);
const working = Buffer.concat([original, Buffer.from([2])]);
function repository(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-images-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgSign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.test');
  const write = (name: string, data: Buffer) => writeFileSync(join(root, name), data);
  return { root, git, write };
}
function imageVersions(preview: DiffPreview) {
  assert.equal(preview.kind, 'image');
  if (preview.kind !== 'image') throw new Error('Expected image');
  return [preview.before, preview.after].map(version => {
    if (!version) return null;
    if (!('dataUrl' in version)) throw new Error(version.notice);
    const data = Buffer.from(version.dataUrl.split(',')[1], 'base64');
    assert.equal(data.length, version.bytes);
    return data;
  });
}

test('image previews preserve binary bytes and distinguish HEAD, index and working tree', async t => {
  const { root, git, write } = repository(t);
  const name = 'photo [1].PNG';
  write(name, original);
  assert.deepEqual(imageVersions(await diffPreview(root, (await status(root))[0])), [null, original]);
  git('add', '.');
  assert.deepEqual(imageVersions(await diffPreview(root, (await status(root))[0])), [null, original]);
  git('commit', '-qm', 'first');
  const first = git('rev-parse', 'HEAD');
  assert.deepEqual(imageVersions(await diffPreview(root, (await files(root, first))[0], first)), [null, original]);
  write(name, indexed); git('add', '.'); write(name, working);
  const changes = await status(root);
  assert.deepEqual(imageVersions(await diffPreview(root, changes.find(c => c.group === 'staged')!)), [original, indexed]);
  assert.deepEqual(imageVersions(await diffPreview(root, changes.find(c => c.group === 'unstaged')!)), [indexed, working]);
  git('commit', '-qm', 'second');
  const second = git('rev-parse', 'HEAD');
  assert.deepEqual(imageVersions(await diffPreview(root, (await files(root, second))[0], second)), [original, indexed]);
  assert.deepEqual(imageVersions(await diffPreview(root, (await files(root, first, false, second))[0], first, undefined, second)), [indexed, original]);
  assert.deepEqual(imageVersions(await diffPreview(root, (await amendStaged(root, second))[0], second)), [original, indexed]);
});

test('image renames, deletions and root amend use the correct old path and missing sides', async t => {
  const { root, git, write } = repository(t);
  write('old.png', original); git('add', '.'); git('commit', '-qm', 'first');
  const first = git('rev-parse', 'HEAD');
  assert.deepEqual(imageVersions(await diffPreview(root, (await amendStaged(root, first))[0], first)), [null, original]);
  git('mv', 'old.png', 'new.png');
  assert.deepEqual(imageVersions(await diffPreview(root, (await status(root))[0])), [original, original]);
  git('commit', '-qm', 'rename');
  const renamed = git('rev-parse', 'HEAD');
  assert.deepEqual(imageVersions(await diffPreview(root, (await files(root, renamed))[0], renamed)), [original, original]);
  rmSync(join(root, 'new.png'));
  assert.deepEqual(imageVersions(await diffPreview(root, (await status(root))[0])), [original, null]);
  git('add', '.');
  assert.deepEqual(imageVersions(await diffPreview(root, (await status(root))[0])), [original, null]);
});

test('stash untracked images are read from the untracked parent', async t => {
  const { root, git, write } = repository(t);
  git('commit', '--allow-empty', '-qm', 'base');
  write('saved.png', original); git('stash', 'push', '-qu');
  const hash = git('rev-parse', 'stash@{0}');
  const parent = git('rev-parse', hash + '^3');
  assert.deepEqual(imageVersions(await diffPreview(root, (await files(root, hash, true))[0], hash, parent)), [null, original]);
});

test('image previews bound large files, reject symlinks and traversal, and retain text diffs', async t => {
  const { root, git, write } = repository(t);
  write('large.png', Buffer.alloc(10 * 1024 * 1024 + 1));
  let preview = await diffPreview(root, (await status(root))[0]);
  assert.equal(preview.kind, 'image');
  if (preview.kind === 'image') assert.match(JSON.stringify(preview.after), /10 MiB/);
  git('add', '.');
  preview = await diffPreview(root, (await status(root))[0]);
  if (preview.kind === 'image') assert.match(JSON.stringify(preview.after), /10 MiB/);
  write('note.txt', Buffer.from('hello\n'));
  assert.deepEqual(await diffPreview(root, (await status(root)).find(c => c.path === 'note.txt')!), { kind: 'text', patch: '@@ -0,0 +1,1 @@\n+hello' });
  symlinkSync('note.txt', join(root, 'link.png'));
  preview = await diffPreview(root, (await status(root)).find(c => c.path === 'link.png')!);
  if (preview.kind === 'image') assert.match(JSON.stringify(preview.after), /regular image files/);
  git('add', 'link.png');
  preview = await diffPreview(root, (await status(root)).find(c => c.path === 'link.png')!);
  if (preview.kind === 'image') assert.match(JSON.stringify(preview.after), /regular image files/);
  await assert.rejects(diffPreview(root, { path: '../outside.png', status: '??', group: 'unstaged' }), /Invalid repository path/);
});
