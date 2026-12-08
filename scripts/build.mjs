import { build, context } from 'esbuild';

const shared = { bundle: true, sourcemap: true, logLevel: 'info' };
const targets = [
  {
    ...shared,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    external: ['vscode'],
    platform: 'node',
    format: 'cjs',
    target: 'node20',
  },
  {
    ...shared,
    entryPoints: ['webview/index.tsx'],
    outfile: 'dist/webview.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
  },
];

if (process.argv.includes('--watch')) {
  const contexts = await Promise.all(targets.map(options => context(options)));
  await Promise.all(contexts.map(ctx => ctx.watch()));
} else {
  await Promise.all(targets.map(options => build(options)));
}
