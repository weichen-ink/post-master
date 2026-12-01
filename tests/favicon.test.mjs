import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInternalTsModule } from './helpers/mock-obsidian.mjs';

test('favicon setting distinguishes emoji from image paths and recognises versioned assets', () => {
  const { isEmojiFavicon } = loadInternalTsModule('src/core/favicon.ts', {});
  const { isVersionedSiteAssetPath } = loadInternalTsModule('src/core/publish-file.ts', {});
  for (const value of ['🌿', '👨‍👩‍👧', '微', ' 🌿 ']) assert.equal(isEmojiFavicon(value), true, value);
  for (const value of ['', 'icon.png', '/src/assets/x.png', 'https://a.b/c.ico', 'logo', '🌿🌿🌿']) {
    assert.equal(isEmojiFavicon(value), false, value);
  }
  assert.equal(isVersionedSiteAssetPath('src/assets/site-favicon-' + 'a'.repeat(40) + '.png'), true);
  assert.equal(isVersionedSiteAssetPath('src/assets/site-favicon.png'), false);
});
