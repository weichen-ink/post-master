export const repository = { owner: 'post-master-demo', name: 'digital-garden', branch: 'main' };
export const token = 'post-master-demo-token';
export const archivePath = 'src/content/posts/demo-archived.md';
export const articlePath = 'src/content/posts/First post.md';

export const archivedNote = `---
title: Archived Demo Post
slug: demo-archived
date: 2026-01-01
share: true
---
This post exists only on the simulated remote.
`;

export function seedVault() {
  return {
    'Demo/First post.md': `---
title: First Demo Post
slug: demo-first-post
date: 2026-02-01
share: true
---
A sample note published from the Post Master browser demo.

![[demo-cover.jpg]]
`,
    'Demo/Field notes.md': `---
title: Demo Field Notes
slug: demo-field-notes
type: page
share: true
---
A standalone page in the demo vault.
`,
    'Demo/Reading log.md': `---
title: Demo Reading Log
slug: demo-reading-log
type: book
share: true
---
A book in the demo vault.
`,
    'Demo/Unpublished draft.md': `---
title: Unpublished Demo Draft
slug: demo-private-draft
share: false
---
Publish this note to exercise the share confirmation.
`,
  };
}

export function demoSettings(previewUrl, archiveSha) {
  const target = JSON.stringify(['github', repository.owner, repository.name, repository.branch, '']);
  const scope = `${target}:[]`;
  return {
    githubOwner: repository.owner,
    githubRepo: repository.name,
    githubBranch: repository.branch,
    contentBaseDir: '',
    publishedFiles: {
      [scope]: { [archivePath]: { sha: archiveSha, sourcePath: 'Demo/demo-archived.md' } },
    },
    siteUrlOverride: previewUrl,
    autoCopyUrlOnPublish: false,
    repoVerified: false,
    language: 'zh',
  };
}
