import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const demoDir = fileURLToPath(new URL('.', import.meta.url));
export const demoCover = join(demoDir, 'demo-cover.png');

export function findSiteTemplate() {
  const override = process.env.POST_MASTER_DEMO_TEMPLATE;
  if (override) {
    const template = resolve(override);
    if (!existsSync(join(template, 'site.config.json'))) {
      throw new Error('POST_MASTER_DEMO_TEMPLATE must point to a website template.');
    }
    return template;
  }
  let parent = dirname(resolve(demoDir));
  for (;;) {
    const candidate = join(parent, 'post-master-template');
    if (existsSync(join(candidate, 'site.config.json'))) return candidate;
    const next = dirname(parent);
    if (next === parent) throw new Error('Set POST_MASTER_DEMO_TEMPLATE to the website template directory.');
    parent = next;
  }
}
