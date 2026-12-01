const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const buildOptions = require('./build-config.cjs');

const root = path.resolve(__dirname, '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const manifest = readJson('manifest.json');
const { version, minAppVersion } = manifest;
const desktop = process.argv.includes('--desktop');
const tagIndex = process.argv.indexOf('--tag');
const tag = tagIndex === -1 ? version : process.argv[tagIndex + 1];

assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Invalid Obsidian release version');
assert.equal(readJson('package.json').version, version, 'package.json version differs from manifest');
assert.equal(readJson('package-lock.json').version, version, 'Lockfile version differs from manifest');
assert.equal(readJson('versions.json')[version], minAppVersion, 'versions.json differs from manifest');
assert.equal(tag, version, 'Git tag must exactly match the manifest version');
assert.equal(manifest.isDesktopOnly, false, 'Market build must support desktop and mobile');

const release = path.join(root, 'release');
const variant = desktop ? `${version}-desktop` : version;
const releaseAssets = path.join(release, variant);
fs.mkdirSync(releaseAssets, { recursive: true });

const main = path.join(releaseAssets, 'main.js');
const result = esbuild.buildSync({
  ...buildOptions,
  define: { __POST_MASTER_LOCAL_EXPORT__: String(desktop) },
  outfile: main,
  metafile: true,
});
if (!desktop) {
  assert.ok(!Object.keys(result.metafile.inputs).some((name) => name.endsWith('/local-exporter.ts')),
    'Market build contains the Node.js local export backend');
  fs.copyFileSync(main, path.join(root, 'main.js'));
}
fs.writeFileSync(path.join(releaseAssets, 'manifest.json'),
  JSON.stringify({ ...manifest, isDesktopOnly: desktop }, null, 2) + '\n');
fs.copyFileSync(path.join(root, 'styles.css'), path.join(releaseAssets, 'styles.css'));

const zip = path.join(release, `post-master-${variant}.zip`);
const stagedZip = path.join(releaseAssets, 'assets.zip');
if (fs.existsSync(stagedZip)) fs.unlinkSync(stagedZip);
execFileSync('zip', ['-q', '-X', stagedZip, 'main.js', 'manifest.json', 'styles.css'], { cwd: releaseAssets });
fs.renameSync(stagedZip, zip);
console.log(`[package] Release assets: ${releaseAssets}`);
console.log(`[package] Manual installation: ${zip}`);
