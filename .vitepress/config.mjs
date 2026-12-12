import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { buildInfo, createCorpus, docsConfig, pageCounts, readGit, writeCorpus } from '@spellkave/docs-theme/build';
import { facts, groupNames, inventory, pageFile, repository, root, route } from './pages.mjs';

const entries = inventory();
const build = buildInfo(root);
const srcDir = join(root, '.vitepress/src');
rmSync(srcDir, { recursive: true, force: true });
for (const { source, text } of entries) {
  const file = join(srcDir, pageFile(source));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
const corpus = createCorpus({ root, site: 'games', repository, build, route,
  metadata: Object.fromEntries(entries.map(entry => [entry.source, entry.metadata])) });
const status = { ...facts(build), corpus: { ...corpus, pages: [...corpus.pages, { source: 'status.md', group: 'Status', quality: 'origin', generated: true }] } };
const statusMeta = { title: 'Documentation status', summary: 'Inspect the documentation build and repository inventory.', kind: 'status', audience: ['developer', 'maintainer', 'owner', 'agent'], quality: 'origin', tags: ['documentation', 'status'] };
const statusText = '---\n' + Object.entries(statusMeta).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n') + '\n---\n\n# Documentation status\n\n' + Object.entries({
  Build: { revision: build.revision, built: build.dateTime, branch: status.branch },
  Release: status.release, Units: status.units, Tests: status.tests, Pages: pageCounts(status.corpus.pages), Checks: status.checks,
}).map(([heading, value]) => `## ${heading}\n\n${typeof value === 'string' ? value : '```json\n'+JSON.stringify(value, null, 2)+'\n```'}\n`).join('\n');
const generated = { ...statusMeta, path: '/status', source: 'status.md', raw: '/raw/status.md', group: 'Status', generated: true, updated: build.dateTime.slice(0, 10), sha256: createHash('sha256').update(statusText).digest('hex') };
writeFileSync(join(srcDir, 'status.md'), '# Documentation status\n\n<DocsStatus />\n');
const sidebar = groupNames.map(group => ({ text: group, collapsed: group !== 'Start here', items: entries.filter(entry => entry.metadata.group === group).map(entry => ({ text: entry.metadata.title, link: route(entry.source) })) }));
sidebar.find(group => group.text === 'Status').items.push({ text: statusMeta.title, link: '/status' });
const shared = docsConfig({ root, site: 'games', name: 'Games', isPublic: true, repository, build, status, sidebar: sidebar.filter(group => group.items.length) });
const sources = new Set(entries.map(entry => entry.source));
const tracked = new Set(readGit(root, ['ls-files', '-z']).split('\0').filter(Boolean));
const original = new Map(entries.map(entry => [pageFile(entry.source), entry.source]));

export default {
  ...shared, srcDir, outDir: join(root, '.vitepress/dist'), cacheDir: join(root, '.vitepress/cache'),
  themeConfig: { ...shared.themeConfig, nav: [{ text: 'Start here', link: '/' }, ...shared.themeConfig.nav], search: { provider: 'local' } },
  markdown: {
    config(md) {
      md.core.ruler.push('repository-links', state => {
        const source = original.get(state.env.relativePath);
        if (!source) return;
        if (entries.find(entry => entry.source === source)?.metadata.quality === 'undeclared') {
          const notice = new state.Token('html_block', '', 0);
          notice.content = '<p><strong>Quality: undeclared.</strong> Core documentation metadata is incomplete.</p>';
          state.tokens.unshift(notice);
        }
        for (const block of state.tokens) for (const token of block.children ?? []) {
          if (token.type !== 'link_open' && token.type !== 'image') continue;
          const attr = token.type === 'image' ? 'src' : 'href';
          const href = token.attrGet(attr);
          if (!href || /^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(href)) continue;
          const [, path, suffix] = /^([^?#]*)(.*)$/.exec(href);
          const target = posix.normalize(posix.join(posix.dirname(source), decodeURIComponent(path))).replace(/\/$/, '');
          if (sources.has(target)) token.attrSet(attr, route(target) + suffix);
          else if (tracked.has(target) || [...tracked].some(file => file.startsWith(target + '/'))) {
            const type = tracked.has(target) ? (token.type === 'image' ? 'raw' : 'blob') : 'tree';
            token.attrSet(attr, `${repository}/${type}/${build.revision}/${target}${suffix}`);
          }
        }
      });
      const allowed = new Set('a b br code details div em i img kbd li ol p pre span strong sub summary sup table tbody td th thead tr ul'.split(' '));
      for (const type of ['html_inline', 'html_block']) md.renderer.rules[type] = (tokens, index, _options, env) => env.relativePath === 'status.md' ? tokens[index].content
        : tokens[index].content.replace(/<!--[\s\S]*?-->|<\/?([a-z][\w-]*)(?=[\s>/])/gi, (match, tag) => !tag || allowed.has(tag.toLowerCase()) ? match : '&lt;' + match.slice(1));
      const inlineCode = md.renderer.rules.code_inline;
      md.renderer.rules.code_inline = (tokens, index, ...args) => {
        tokens[index].attrSet('v-pre', '');
        return inlineCode(tokens, index, ...args);
      };
    },
  },
  transformPageData(page) {
    shared.transformPageData(page);
    const entry = entries.find(entry => pageFile(entry.source) === page.relativePath);
    if (entry?.metadata.quality === 'undeclared') page.frontmatter.description = 'Undeclared documentation metadata';
  },
  buildEnd({ outDir }) {
    writeCorpus({ root, outDir, corpus });
    writeFileSync(join(outDir, 'raw/status.md'), statusText);
    writeFileSync(join(outDir, 'corpus.json'), JSON.stringify({ ...corpus, pages: [...corpus.pages, generated] }, null, 2) + '\n');
  },
};
