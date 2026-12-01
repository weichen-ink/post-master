import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export function createSiteBuilder(template, previewUrl, { basePath = '' } = {}) {
  const modules = resolve(process.env.POST_MASTER_DEMO_NODE_MODULES || join(template, 'node_modules'));
  let output;
  let generation = 0;
  let running;
  const pending = [];
  let builds = [];

  async function build({ run, files, version }) {
    run.status = 'building';
    const includeOutput = (value) => {
      if (value) run.log = (run.log + value).slice(-20000);
    };
    let folder;
    try {
      if (!(await stat(join(modules, '.bin', 'astro')).catch(() => null))) {
        throw new Error('Astro dependencies are missing. Run npm --prefix post-master-template ci from the workspace root.');
      }
      folder = await mkdtemp(join(tmpdir(), 'post-master-demo-'));
      await Promise.all(['src', 'scripts', 'public', 'astro.config.mjs', 'package.json', 'tsconfig.json']
        .map((name) => cp(join(template, name), join(folder, name), { recursive: true })));
      for (const group of ['posts', 'pages', 'books']) {
        const path = join(folder, 'src', 'content', group);
        await rm(path, { recursive: true, force: true });
        await mkdir(path, { recursive: true });
      }
      for (const [path, content] of files) {
        const target = join(folder, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content);
      }
      const buildModules = join(folder, 'node_modules');
      await mkdir(buildModules);
      const packages = (await readdir(modules)).filter((name) => name === '.bin' || !name.startsWith('.'));
      await Promise.all(packages.map((name) =>
        symlink(join(modules, name), join(buildModules, name), 'junction')));

      const env = {
        ...process.env, SITE_URL: previewUrl, BASE_PATH: basePath,
        POST_MASTER_GITHUB_PAGES: String(Boolean(basePath)), ASTRO_TELEMETRY_DISABLED: '1',
      };
      const commands = [
        ['tsx', 'scripts/prepare-content-data.ts'],
        ['tsx', 'scripts/prepare-media.ts'],
        ['tsx', 'scripts/watermark-images.ts'],
        ['astro', 'build'],
        ['pagefind', '--site', 'dist'],
      ];
      for (const [command, ...args] of commands) {
        includeOutput(`$ ${command} ${args.join(' ')}\n`);
        const bin = join(folder, 'node_modules', '.bin', command);
        const useNode = command === 'tsx';
        const result = await exec(useNode ? process.execPath : bin, useNode ? ['--import', 'tsx', ...args] : args, {
          cwd: folder, env, timeout: 90000, maxBuffer: 2 * 1024 * 1024,
        });
        includeOutput(result.stdout);
        includeOutput(result.stderr);
      }
      run.status = 'success';
      if (version === generation) {
        const previous = output;
        output = folder;
        folder = undefined;
        if (previous) await rm(previous, { recursive: true, force: true });
      }
    } catch (error) {
      includeOutput(error.stdout);
      includeOutput(error.stderr);
      includeOutput(`\n${error.message}`);
      run.status = 'failed';
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  }

  return {
    enqueue(sha, files) {
      const run = { sha, status: 'queued', log: '' };
      builds.unshift(run);
      pending.push({ run, files, version: generation });
      running ??= (async () => {
        while (pending.length) await build(pending.shift());
      })().finally(() => { running = undefined; });
    },
    async reset() {
      generation++;
      pending.length = 0;
      builds = [];
      const previous = output;
      output = undefined;
      if (previous) await rm(previous, { recursive: true, force: true });
    },
    get output() { return output && join(output, 'dist'); },
    get builds() { return builds; },
    async wait() { await running; },
    async close() {
      await this.reset();
      await running;
    },
  };
}
