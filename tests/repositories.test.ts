import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import * as path from 'node:path';
import { buildSync } from 'esbuild';
import { repositoryPathKey } from '../src/repositoryPaths';

test('Windows repository identity ignores casing and separator differences while POSIX paths retain case', () => {
  assert.equal(repositoryPathKey('C:\\Users\\curtis\\Projects\\Eto', 'win32'), repositoryPathKey('c:/users/Curtis/projects/eto/', 'win32'));
  assert.equal(repositoryPathKey('\\\\SERVER\\Share\\Eto\\', 'win32'), repositoryPathKey('\\\\server\\share\\eto', 'win32'));
  assert.equal(repositoryPathKey('C:\\', 'win32'), repositoryPathKey('c:/', 'win32'));
  assert.notEqual(repositoryPathKey('/repos/Eto', 'linux'), repositoryPathKey('/repos/eto', 'linux'));
  assert.notEqual(repositoryPathKey('/repos/Eto', 'darwin'), repositoryPathKey('/repos/eto', 'darwin'));
});

const bundle = buildSync({ entryPoints: [path.join(import.meta.dirname, '../src/repositories.ts')], bundle: true,
  write: false, format: 'cjs', platform: 'node', external: ['vscode'] }).outputFiles[0].text;
const pathBundle = buildSync({ entryPoints: [path.join(import.meta.dirname, '../src/repositoryPaths.ts')], bundle: true,
  write: false, format: 'cjs', platform: 'node' }).outputFiles[0].text;

function fixture(platform: 'win32' | 'linux', workspaceRoots: string[], discoveredRoots: string[], modules: string[] = []) {
  const callbacks: (() => void)[] = [];
  const disposable = { dispose() {} };
  const uri = (fsPath: string) => ({ scheme: 'file', fsPath });
  const discovered = discoveredRoots.map((root, index) => ({ rootUri: uri(root), state: {
    submodules: index === 0 ? modules.map(path => ({ path })) : [],
    onDidChange: (callback: () => void) => { callbacks.push(callback); return disposable; },
  } }));
  const api = { repositories: discovered, onDidOpenRepository: () => disposable, onDidCloseRepository: () => disposable };
  const vscode = { workspace: { isTrusted: true, workspaceFolders: workspaceRoots.map(root => ({ uri: uri(root) })) },
    extensions: { getExtension: () => ({ activate: async () => ({ getAPI: () => api }) }) } };
  const execFile = Object.assign(() => {}, { [promisify.custom]: async (_cmd: string, _args: string[], options: { cwd: string }) =>
    ({ stdout: options.cwd.replaceAll('\\', '/') + '\n' }) });
  const realRequire = createRequire(path.join(import.meta.dirname, '../package.json'));
  const require = (name: string) => name === 'vscode' ? vscode : name === 'node:path' ? platform === 'win32' ? path.win32 : path.posix
    : name === 'node:child_process' ? { execFile } : realRequire(name);
  const load = (code: string) => {
    const module: { exports: Record<string, any> } = { exports: {} };
    runInNewContext(code, { exports: module.exports, module, require, process: { platform, env: {} } });
    return module.exports;
  };
  return { repositories: new (load(bundle).Repositories)(), callbacks, canonical: load(pathBundle).canonicalRepositoryPath };
}

test('Windows discovery merges workspace and Git casing variants and routes refreshes to the displayed root', async () => {
  const preferred = 'C:\\Users\\curtis\\Projects\\Eto';
  const f = fixture('win32', [preferred, preferred.toLowerCase()], ['c:\\Users\\curtis\\Projects\\Eto', 'C:\\USERS\\CURTIS\\PROJECTS\\ETO']);
  const changed: string[] = [];
  await f.repositories.initialize(() => {}, (root: string) => changed.push(root));
  const roots = await f.repositories.roots();
  assert.deepEqual(Array.from(roots), [preferred]);
  for (const callback of f.callbacks) callback();
  assert.deepEqual(changed, [preferred, preferred]);
  assert.equal(f.canonical(roots, preferred.toLowerCase()), preferred);
  f.repositories.dispose();
});

test('Windows discovery still excludes registered submodules when their path casing differs', async () => {
  const parent = 'C:\\Projects\\Eto';
  const f = fixture('win32', [parent], ['c:\\projects\\eto', 'C:\\PROJECTS\\ETO\\LIB\\MONOMAC'], ['lib/monomac']);
  await f.repositories.initialize(() => {}, () => {});
  assert.deepEqual(Array.from(await f.repositories.roots()), [parent]);
  f.repositories.dispose();
});

test('POSIX discovery preserves separate repositories whose names differ only by case', async () => {
  const f = fixture('linux', ['/repos/Eto'], ['/repos/eto']);
  await f.repositories.initialize(() => {}, () => {});
  const roots = await f.repositories.roots();
  assert.deepEqual(Array.from(roots), ['/repos/Eto', '/repos/eto']);
  assert.equal(f.canonical(roots, '/repos/ETO'), undefined);
  f.repositories.dispose();
});
