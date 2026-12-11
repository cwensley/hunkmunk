import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('../scripts/release-version.mjs', import.meta.url);

test('release version comes from the tag and updates both package manifests without changing dependencies', t => {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = { name: 'hunkmunk', version: '0.1.4', devDependencies: { typescript: '~5.9.3' } };
  const lock = { ...manifest, lockfileVersion: 3, packages: { '': manifest, 'node_modules/typescript': { version: '5.9.3' } } };
  writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify(lock));
  for (const tag of ['v1.2.3', '1.2.3', 'v0.0.0']) {
    execFileSync(process.execPath, [script.pathname, tag], { cwd: root, stdio: 'pipe' });
    const version = tag.replace(/^v/, '');
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')), { ...manifest, version });
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')), {
      ...lock, version, packages: { ...lock.packages, '': { ...manifest, version } },
    });
  }
  const before = readFileSync(join(root, 'package.json'), 'utf8');
  const lockBefore = readFileSync(join(root, 'package-lock.json'), 'utf8');
  for (const tag of ['', 'release-1.2.3', 'v1.2', 'v01.2.3', 'v1.2.3-beta.1', 'v1.2.3+build', 'v1.2.3\n', 'v9007199254740992.0.0']) {
    assert.throws(() => execFileSync(process.execPath, [script.pathname, tag], { cwd: root, stdio: 'pipe' }), /Release tag must/);
    assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), before);
    assert.equal(readFileSync(join(root, 'package-lock.json'), 'utf8'), lockBefore);
  }
});
