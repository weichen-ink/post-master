import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedVault } from './fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const vault = join(root, '.demo-vault');
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
const config = join(vault, '.obsidian');
const plugin = join(config, 'plugins', manifest.id);
await mkdir(plugin, { recursive: true });

for (const file of ['manifest.json', 'main.js', 'styles.css']) {
  await copyFile(join(root, file), join(plugin, file));
}

async function seed(path, content) {
  try {
    await writeFile(path, content, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

await seed(join(config, 'community-plugins.json'), JSON.stringify([manifest.id]));
await mkdir(join(vault, 'Demo'), { recursive: true });
for (const [path, content] of Object.entries(seedVault())) {
  await seed(join(vault, path), content);
}
try {
  await copyFile(join(root, '../post-master-template/src/content/posts/demo-sky.jpg'), join(vault, 'Demo/demo-cover.jpg'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

console.log('Open the demo vault in Obsidian:', vault);
