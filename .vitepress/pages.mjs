import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { trackedPages, readGit } from '@spellkave/docs-theme/build';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const repository = 'https://github.com/b4mad-technologies/sk-games';
export const groupNames = ['Start here', 'Guides', 'Concepts', 'Reference', 'Language', 'Behaviour', 'Decisions', 'Agent skills', 'Maintainers', 'Content', 'Status'];
const kinds = Object.fromEntries([
  ['Start here', 'overview tutorial'], ['Guides', 'guide recipe pattern repair'],
  ['Concepts', 'concept'], ['Reference', 'reference changelog'], ['Language', 'language'],
  ['Behaviour', 'behaviour'], ['Decisions', 'decision'], ['Agent skills', 'skill'],
  ['Maintainers', 'record'], ['Content', 'content'], ['Status', 'status'],
].flatMap(([group, values]) => values.split(' ').map(value => [value, group])));
const audiences = new Set('player author developer operator maintainer owner agent'.split(' '));
const qualities = new Set('tested origin unverified historical planned'.split(' '));
export const pageFile = source => source.replace(/(^|\/)README\.md$/, '$1index.md').replaceAll('/.', '/_');
export const route = source => '/' + pageFile(source).replace(/\.md$/, '').replace(/(^|\/)index$/, '$1');

export function classify(source, text, rules) {
  const matches = rules.rules.filter(rule => new RegExp(rule.pattern).test(source));
  if (matches.length !== 1 || !groupNames.includes(matches[0].group)) throw new Error(`${source}: expected exactly one known path group`);
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const own = header ? parse(header[1]) : {};
  if ('updated' in own) throw new Error(`${source}: updated belongs to the build`);
  const meta = { ...rules.metadata?.[source], ...own };
  if (typeof meta.audience === 'string') meta.audience = [meta.audience];
  if (typeof meta.tags === 'string') meta.tags = [meta.tags];
  const complete = ['title', 'summary', 'kind', 'quality'].every(key => typeof meta[key] === 'string' && meta[key].trim())
    && Array.isArray(meta.audience) && meta.audience.length && Array.isArray(meta.tags) && meta.tags.length;
  if (meta.kind && !kinds[meta.kind]) throw new Error(`${source}: invalid kind`);
  if (meta.audience?.some(value => !audiences.has(value))) throw new Error(`${source}: invalid audience`);
  if (meta.quality && !qualities.has(meta.quality)) throw new Error(`${source}: invalid quality`);
  if (meta.tags?.some(value => typeof value !== 'string' || !/^[a-z][a-z0-9-]*$/.test(value))) throw new Error(`${source}: invalid tag`);
  const group = !complete ? matches[0].group : meta.audience.length === 1 && meta.audience[0] === 'maintainer' ? 'Maintainers' : kinds[meta.kind];
  if (complete && group !== matches[0].group) throw new Error(`${source}: metadata group ${group} differs from path group ${matches[0].group}`);
  return { ...meta, title: meta.title ?? source, group, quality: complete ? meta.quality : 'undeclared' };
}

export function inventory() {
  const sources = trackedPages(root);
  if (sources.includes('status.md')) throw new Error('status.md is reserved');
  const rules = JSON.parse(readFileSync(join(root, 'docs-groups.json'), 'utf8'));
  for (const file of Object.keys(rules.metadata)) if (!sources.includes(file)) throw new Error(`${file}: declared metadata is not tracked`);
  const shallow = readGit(root, ['rev-parse', '--is-shallow-repository']) === 'true';
  const entries = sources.map(source => {
    const text = readFileSync(join(root, source), 'utf8');
    const metadata = classify(source, text, rules);
    metadata.updated = shallow ? null : readGit(root, ['log', '-1', '--format=%cs', '--', source]) || null;
    return { source, text, metadata };
  });
  if (new Set(sources.map(pageFile)).size !== sources.length) throw new Error('Page route collision');
  const undeclared = entries.filter(entry => entry.metadata.quality === 'undeclared').length;
  if (undeclared !== rules.undeclaredMax) throw new Error(`Undeclared count ${undeclared}; committed ceiling ${rules.undeclaredMax} must only shrink`);
  return entries;
}

export function facts(build) {
  const tag = readGit(root, ['describe', '--tags', '--abbrev=0', 'origin/main']);
  const units = Object.fromEntries(['package.json', ...readGit(root, ['ls-files', 'apps/*/package.json']).split('\n').filter(Boolean)]
    .map(file => JSON.parse(readFileSync(join(root, file), 'utf8'))).map(pkg => [pkg.name, pkg.version]));
  let checks;
  try { checks = JSON.parse(readFileSync(join(root, '.vitepress/checks.json'), 'utf8')); }
  catch { checks = { Revision: build.revision, Result: 'Not available: run scripts/docs-site-build.' }; }
  return {
    branch: process.env.WORKERS_CI_BRANCH || readGit(root, ['branch', '--show-current']) || process.env.GITHUB_HEAD_REF || 'Not available: detached checkout.',
    release: tag ? { Tag: tag, Date: readGit(root, ['log', '-1', '--format=%cs', tag]), 'Commits on main since tag': readGit(root, ['rev-list', '--count', `${tag}..origin/main`]) }
      : 'Not available: no release tag is reachable from main in this checkout.',
    units,
    tests: { 'Docs unit tests': checks['Docs unit tests'] ?? 'Not available: run scripts/docs-site-build.', 'Application tests by tier': 'Not available in the docs build. Application tests run separately with pnpm test in CI.' },
    checks,
  };
}
