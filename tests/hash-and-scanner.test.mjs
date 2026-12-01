import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createMockVault, loadInternalTsModule } from './helpers/mock-obsidian.mjs';

const hashMod = loadInternalTsModule('src/core/hash.ts');
const fmMod = loadInternalTsModule('src/core/frontmatter.ts');
const scannerMod = loadInternalTsModule('src/core/scanner.ts');

function realGitBlobSha1(buf) {
  return execFileSync('git', ['hash-object', '--stdin'], { input: buf })
    .toString('utf8')
    .trim();
}

test('computeGitBlobSha1 matches real git hash-object across ASCII, Chinese UTF-8, CRLF, and binary', () => {
  const samples = [
    Buffer.from('', 'utf8'),
    Buffer.from('Hello Post Master!\n', 'utf8'),
    Buffer.from('---\nshare: true\ntitle: 数字花园 🌱\n---\r\n正文内容包含中文与双链 [[首页]]！\r\n', 'utf8'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x42, 0x99]),
  ];

  for (const buf of samples) {
    const expected = realGitBlobSha1(buf);
    const actual = hashMod.computeGitBlobSha1(new Uint8Array(buf));
    assert.equal(actual, expected);
  }
});

test('Base64 encode/decode round-trips UTF-8 and arbitrary binary accurately', () => {
  const text = 'Post Master 排版预览 & 发布 ✨';
  assert.equal(hashMod.base64ToUtf8(hashMod.utf8ToBase64(text)), text);

  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) bytes[i] = i;
  const b64 = hashMod.uint8ToBase64(bytes);
  const restored = hashMod.base64ToUint8(b64);
  assert.deepEqual(Array.from(restored), Array.from(bytes));
});

test('Frontmatter parser resolves type: post | page | book, legacy blog-type, and surgical setFrontmatterScalar', () => {
  const docBook = fmMod.parseNoteFrontmatter('---\ntitle: 认知觉醒\nshare: true\ntype: book\n---\n读书笔记');
  assert.equal(fmMod.isNoteMarkedShared(docBook.frontmatter), true);
  assert.equal(fmMod.resolveNoteCollection(docBook.frontmatter), 'books');

  const docLegacyPage = fmMod.parseNoteFrontmatter('---\nshare: true\nblog-type: "page"\n---\n关于');
  assert.equal(fmMod.resolveNoteCollection(docLegacyPage.frontmatter), 'pages');

  const docDefaultPost = fmMod.parseNoteFrontmatter('---\nshare: true\n---\n普通文章');
  assert.equal(fmMod.resolveNoteCollection(docDefaultPost.frontmatter), 'posts');

  // Surgical add share: true without corrupting body or existing keys
  const rawUnshared = '---\ntitle: 草稿\ncategories:\n  - 技术\n---\n正文保持不变';
  const enabled = fmMod.setFrontmatterScalar(rawUnshared, 'share', true);
  assert.match(enabled, /share: true/);
  assert.match(enabled, /正文保持不变$/);
});

test('VaultScanner enforces privacy invariant, routes 3 collections, extracts all 5 asset syntaxes, and skips code blocks', async () => {
  const pngBytes = new Uint8Array([1, 2, 3, 4]);
  const { vault, metadataCache } = createMockVault({
    'Private/secret.md': '---\ntitle: Secret\n---\n![[secret-img.png]]',
    'Archive/old-shared.md': '---\nshare: true\n---\nShould be excluded by folder rule',
    'Posts/hello.md': [
      '---',
      'title: Hello World',
      'share: true',
      'cover: "[[hero.webp]]"',
      '---',
      'Linking to [[Private/secret]] must NOT publish secret.md!',
      'Embed image: ![[inline-pic.png|400]]',
      'Markdown link with spaces: ![pic](folder/space%20img.jpg)',
      '::media{src="[[avatar.png]]" align="right"}',
      '```md',
      '![[fake-in-codeblock.png]]',
      '::media{src="[[fake-directive-img.png]]"}',
      '```',
      'Inline code `![[fake-inline.png]]` and %% ![[fake-comment.png]] %% must be ignored.',
      'Missing image: ![[non-existent.png]]',
    ].join('\n'),
    'Pages/about.md': '---\nshare: true\ntype: page\nslug: about\n---\n::card{title="Me" img="[[avatar.png]]"}',
    'Books/reading.md': '---\nshare: true\ntype: book\ncover: "[[book-cover.jpg]]"\n---\nGreat book!',
    'Assets/secret-img.png': pngBytes,
    'Assets/hero.webp': pngBytes,
    'Assets/inline-pic.png': pngBytes,
    'Posts/folder/space img.jpg': pngBytes,
    'Assets/avatar.png': pngBytes,
    'Assets/book-cover.jpg': pngBytes,
  });

  const scanner = new scannerMod.VaultScanner({ vault, metadataCache });
  const result = await scanner.scanSharedVault({
    excludedFolders: 'Archive, Templates',
  });

  // Only 3 shared non-excluded notes
  assert.equal(result.counts.posts, 1);
  assert.equal(result.counts.pages, 1);
  assert.equal(result.counts.books, 1);

  const targetNotePaths = result.notes.map((n) => n.targetRepoPath).sort();
  assert.deepEqual(targetNotePaths, [
    'src/content/books/reading.md',
    'src/content/pages/about.md',
    'src/content/posts/hello.md',
  ]);

  // Verify private assets & code-block fake assets are NOT included, while real assets route properly
  const targetAssetPaths = result.assets.map((a) => a.targetRepoPath).sort();
  assert.deepEqual(targetAssetPaths, [
    'src/content/books/book-cover.jpg',
    'src/content/posts/avatar.png',
    'src/content/posts/hero.webp',
    'src/content/posts/inline-pic.png',
    'src/content/posts/space img.jpg',
  ]);

  // Verify missing_asset warning only fired for non-existent.png, NOT for fake-in-codeblock.png
  const missingWarnings = result.warnings.filter((w) => w.type === 'missing_asset');
  assert.equal(missingWarnings.length, 1);
  assert.equal(missingWarnings[0].name, 'non-existent.png');
});
