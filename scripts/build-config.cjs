const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

module.exports = {
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  define: { __POST_MASTER_LOCAL_EXPORT__: 'true' },
  banner: {
    js: `/*!\n${fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').trimEnd()}\n*/`,
  },
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2020',
  external: [
    'obsidian',
    '@codemirror/state',
    '@codemirror/view',
    '@codemirror/language'
  ],
  outfile: path.join(root, 'main.js'),
  logLevel: 'warning'
};
