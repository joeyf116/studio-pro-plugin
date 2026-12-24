// Builds the product page into _site/, with download links for the newest
// release that has a Windows installer attached.
// Usage: node site/build.mjs [outDir]   (GH_TOKEN is optional)
import { cpSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(site, '../_site');
const repo = process.env.GITHUB_REPOSITORY ?? 'joeyf116/studio-pro-plugin';
const [owner, name] = repo.split('/');
const repoUrl = `https://github.com/${repo}`;

const headers = { accept: 'application/vnd.github+json', 'user-agent': 'product-page-build' };
if (process.env.GH_TOKEN) headers.authorization = `Bearer ${process.env.GH_TOKEN}`;
const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, { headers });
if (!response.ok) throw new Error(`Could not list releases: HTTP ${response.status}`);

// Releases up to 1.11 used the old name. Later ones also carry a copy of the
// installer under it, for the old app's updater, so the new name wins.
const names = ['Overwound', 'StudioProTab'];
const patterns = { installer: 'Setup-[\\d.]+-x64\\.exe', zip: 'windows-x64\\.zip', linux: 'linux-x64\\.tar\\.gz' };
const pick = (assets, pattern) => names
  .map((name) => assets.find((a) => new RegExp(`^${name}-${pattern}$`).test(a.name) && a.state === 'uploaded'))
  .find(Boolean);
// A release is published before its builds are attached, so skip incomplete ones.
const found = (await response.json())
  .filter((r) => !r.draft && !r.prerelease && /^v?\d+\.\d+\.\d+$/.test(r.tag_name))
  .map((r) => ({ release: r, files: Object.fromEntries(Object.entries(patterns).map(([key, p]) => [key, pick(r.assets, p)])) }))
  .filter(({ files }) => Object.values(files).every(Boolean))
  .sort((a, b) => b.release.tag_name.replace(/^v/, '').localeCompare(a.release.tag_name.replace(/^v/, ''), 'en', { numeric: true }))[0];
if (!found) throw new Error('No release has the installer, zip and Linux build attached');

const { release, files } = found;
const size = (file) => `${(file.size / 1e6).toFixed(1)} MB`;
const values = {
  siteUrl: process.env.SITE_URL ? process.env.SITE_URL.replace(/\/*$/, '/') : `https://${owner}.github.io/${name}/`,
  repoUrl,
  releaseUrl: release.html_url,
  version: release.tag_name.replace(/^v/, ''),
  date: new Date(release.published_at).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }),
  installerName: files.installer.name,
  installerSha: files.installer.digest?.replace(/^sha256:/, '') ?? 'See the release page',
};
for (const [key, file] of Object.entries(files)) {
  values[key + 'Url'] = file.browser_download_url;
  values[key + 'Size'] = size(file);
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const html = readFileSync(join(site, 'index.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!(key in values)) throw new Error(`Unknown placeholder ${key}`);
  return escape(values[key]);
});

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), html);
for (const file of ['style.css', 'demo.js', 'assets']) cpSync(join(site, file), join(out, file), { recursive: true });
console.log(`Built the page for ${release.tag_name} in ${out}`);
