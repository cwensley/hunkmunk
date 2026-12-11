import { readFile, writeFile } from 'node:fs/promises';

// VS Code extension versions require three numeric components. GitHub's
// release title is free-form; the tag is the version source of truth.
const tag = process.argv[2];
const match = /^(?:v)?((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))$/.exec(tag ?? '');
if (!match || match[1].split('.').some(part => !Number.isSafeInteger(Number(part)))) {
  throw new Error('Release tag must be a version such as v1.2.3 or 1.2.3. Use numeric versions for VSIX packages.');
}
const version = match[1];
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
manifest.version = version;
lock.version = version;
lock.packages[''].version = version;
await writeFile('package.json', JSON.stringify(manifest, null, 2) + '\n');
await writeFile('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
console.log(`Building ${manifest.name} ${version} from release ${tag}`);

