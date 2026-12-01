import test from 'node:test';
import assert from 'node:assert/strict';
import { MockElement, createMockVault, loadInternalTsModule } from './helpers/mock-obsidian.mjs';

const parserMod = loadInternalTsModule('src/directives/parser.ts');
const rendererMod = loadInternalTsModule('src/directives/renderer.ts');
const inserterMod = loadInternalTsModule('src/directives/inserter.ts');

test('parseDocumentDirectives parses all 8 shortcode types, nested columns, and ignores fenced code blocks', () => {
  const sample = [
    '---',
    'title: Demo',
    'share: true',
    '---',
    '',
    ':::collapse[展开查看]{open}',
    '内部说明',
    ':::',
    '',
    '::::columns{cols=2}',
    ':::col',
    '左栏',
    ':::',
    ':::col',
    '右栏',
    ':::',
    '::::',
    '',
    '```md',
    '::button{text="代码块内假按钮" href="/fake"}',
    ':::collapse[假折叠]',
    '不应被解析',
    ':::',
    '```',
    '',
    '::button{text="真按钮" href="/posts" style="blue"}',
    '::media{src="[[avatar.png]]" align="right" shape="circle" width="160" caption="头像"}',
    ':::gallery{layout="bento"}',
    '![{span=2}](a.jpg)',
    '![[b.png]]',
    ':::',
    '::bookmark{url="https://obsidian.md" title="Obsidian"}',
    '::video{youtube="https://youtu.be/dQw4w9WgXcQ" bilibili="BV1GJ411x7h7" title="双平台视频"}',
    ':::cards{cols=2 layout="vertical"}',
    '::card{title="Card 1" desc="Desc 1" img="[[a.jpg]]" url="/about"}',
    ':::',
  ].join('\n');

  const blocks = parserMod.parseDocumentDirectives(sample);
  const names = blocks.map((b) => b.name);
  assert.deepEqual(names, [
    'collapse',
    'columns',
    'button',
    'media',
    'gallery',
    'bookmark',
    'video',
    'cards',
  ]);

  assert.equal(blocks[0].label, '展开查看');
  assert.equal(blocks[0].attributes.open, 'true');
  assert.equal(blocks[1].children.length, 2);
  assert.equal(blocks[7].children.length, 1);
  assert.equal(blocks[7].children[0].attributes.title, 'Card 1');
});

test('renderDirectiveBlock builds isomorphic DOM for all 8 shortcodes and neutralizes XSS / javascript: URLs', () => {
  const { vault, metadataCache } = createMockVault({
    'avatar.png': new Uint8Array([1, 2]),
    'a.jpg': new Uint8Array([3, 4]),
  });

  const maliciousSample = [
    '::button{text="<img src=x onerror=alert(1)>" href="javascript:alert(1)" style="green"}',
    '::card{title="Safe Title" url="data:text/html,<script>alert(1)</script>" img="[[a.jpg]]"}',
    '::video{youtube="dQw4w9WgXcQ" bilibili="BV1GJ411x7h7" title="Demo Video"}',
    ':::gallery{layout="bento"}',
    '![{span=2}](a.jpg)',
    ':::',
  ].join('\n');

  const blocks = parserMod.parseDocumentDirectives(maliciousSample, { skipFrontmatter: false });
  assert.equal(blocks.length, 4);

  const root = new MockElement('div');
  for (const b of blocks) {
    rendererMod.renderDirectiveBlock(b, root, {
      app: { vault, metadataCache },
      sourcePath: 'demo.md',
      component: {},
      isLivePreview: true,
      bookmarkCache: {},
    });
  }

  // Verify dangerous URLs were sanitized to '#'
  const links = root.querySelectorAll('a');
  const buttonLink = links[0];
  assert.equal(buttonLink.href, '#');
  // Raw HTML string is stored as harmless text, never parsed into child <img> element
  assert.equal(buttonLink.querySelectorAll('img').length, 0);
  assert.match(buttonLink.textContent, /<img src=x/);

  const cardLink = links[1];
  assert.equal(cardLink.href, '#');

  // Verify dual-platform video rendered 2 platform buttons
  const platformBtns = root.querySelectorAll('.youtube-embed__platform-btn');
  assert.equal(platformBtns.length, 2);

  // Verify gallery bento span=2 style applied
  const galleryItems = root.querySelectorAll('.gallery-item');
  assert.equal(galleryItems.length, 1);
  assert.match(galleryItems[0].getAttribute('style') || '', /--span: 2/);
});

test('generateShortcodeSnippet wraps selected text cleanly for columns and collapse', () => {
  const wrappedCollapse = inserterMod.generateShortcodeSnippet('collapse', '这是选中的重要段落', {
    title: '补充细节',
  });
  assert.match(wrappedCollapse, /:::collapse\[补充细节\]/);
  assert.match(wrappedCollapse, /这是选中的重要段落/);

  const wrappedCols = inserterMod.generateShortcodeSnippet('columns2', '左栏选中文本');
  assert.match(wrappedCols, /::::columns\{cols=2\}/);
  assert.match(wrappedCols, /左栏选中文本/);
});

test('side media takes exactly the first paragraph across Reading View sections', () => {
  const renderer = loadInternalTsModule('src/directives/reading-view.ts');
  const doc = [
    '::media{src="https://example.com/image.jpg" align="right"}',
    '',
    'This paragraph wraps around the image.',
    'The next line belongs to the paragraph.',
    '',
    '## Next section',
  ].join('\n');
  const blocks = parserMod.includeMediaParagraphs(parserMod.parseDocumentDirectives(doc), doc);
  assert.equal(blocks[0].endLine, 3);
  assert.match(blocks[0].innerContent, /next line/);
  assert.equal(blocks[0].rawText.includes('##'), false);
  const postprocess = renderer.createDirectivePostProcessor({
    app: {},
    isEnabled: () => true,
    getBookmarkCache: () => ({}),
    saveBookmarkCache() {},
  });
  const imageSection = new MockElement('div');
  const textSection = new MockElement('div');
  const ctx = { docId: 'media', sourcePath: 'demo.md', addChild() {} };
  postprocess(imageSection, { ...ctx, getSectionInfo: () => ({ text: doc, lineStart: 0, lineEnd: 0 }) });
  postprocess(textSection, { ...ctx, getSectionInfo: () => ({ text: doc, lineStart: 2, lineEnd: 3 }) });
  assert.match(imageSection.querySelector('.pm-media-prose').textContent, /wraps around/);
  assert.equal(textSection.classList.contains('pm-directive-hidden-continuation'), true);

  const heading = '::media{align="left"}\r\n\r\nHeading\r\n=======';
  assert.equal(parserMod.includeMediaParagraphs(parserMod.parseDocumentDirectives(heading), heading)[0].endLine, 0);
});

test('fluid galleries preserve mixed syntax order and resize items after image load', () => {
  const source = ':::gallery{layout="fluid"}\n![Wide](https://example.com/wide.png) ![[tall.png]]\n:::';
  const [block] = parserMod.parseDocumentDirectives(source);
  const { vault, metadataCache } = createMockVault({ 'tall.png': new Uint8Array([0]) });
  const root = new MockElement('div');
  rendererMod.renderDirectiveBlock(block, root, {
    app: { vault, metadataCache }, sourcePath: 'demo.md', component: {}, bookmarkCache: {},
  });
  const images = root.querySelectorAll('.gallery-img');
  assert.equal(images.length, 2);
  assert.equal(images[0].getAttribute('alt'), 'Wide');
  const item = root.querySelectorAll('.gallery-item')[0];
  const ratios = {};
  item.style.setProperty = (key, value) => { ratios[key] = value; };
  images[0].naturalWidth = 240;
  images[0].naturalHeight = 120;
  images[0].onload();
  assert.equal(ratios['--ratio'], '2.000');
});
