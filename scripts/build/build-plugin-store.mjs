// Build the offline plugin store bundled with OFMP from plugin-examples/.
// The output lives under assets/plugin-store and is included in Windows builds.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const examplesRoot = path.join(repoRoot, 'plugin-examples');
const storeRoot = path.join(repoRoot, 'assets', 'plugin-store');
const archiveRoot = path.join(storeRoot, 'plugins');
const catalogPath = path.join(storeRoot, 'catalog.json');
const FIXED_MTIME = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function fail(message) {
  throw new Error(message);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkRelativePath(value, label) {
  if (typeof value !== 'string' || !value) fail(label + ' must be a non-empty string');
  if (value.length > 240) fail(label + ' is too long');
  if (value.includes('\\') || value.includes('\0')) fail(label + ' contains invalid characters');
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) fail(label + ' must be a relative path');
  for (const segment of value.split('/')) {
    if (!segment || segment === '.' || segment === '..') fail(label + ' contains an unsafe path segment');
    if (segment.startsWith('.')) fail(label + ' contains a hidden path segment');
  }
  return value;
}

function normalizeManifest(raw, folder) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(folder + ': plugin.json must contain a JSON object');
  if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    fail(folder + ': id must match ' + ID_PATTERN + ' (2-64 chars, lowercase letters, digits, dot, dash, underscore)');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) fail(folder + ': name must be 1-80 characters');
  if (typeof raw.version !== 'string' || !VERSION_PATTERN.test(raw.version)) fail(folder + ': version must be a semantic version like 1.0.0');
  if (raw.apiVersion !== 1) fail(folder + ': apiVersion must be 1');
  checkRelativePath(raw.main, folder + ': main');
  if (!raw.main.endsWith('.js')) fail(folder + ': main must be a .js file');
  let styles = [];
  if (raw.styles !== undefined) {
    if (!Array.isArray(raw.styles) || raw.styles.length > 16) fail(folder + ': styles must be an array of at most 16 CSS files');
    styles = raw.styles.map((style, index) => {
      checkRelativePath(style, folder + ': styles[' + index + ']');
      if (!style.endsWith('.css')) fail(folder + ': styles[' + index + '] must be a .css file');
      return style;
    });
    if (new Set(styles).size !== styles.length) fail(folder + ': styles contains duplicate entries');
  }
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 500)) {
    fail(folder + ': description must be a string of at most 500 characters');
  }
  if (raw.author !== undefined && (typeof raw.author !== 'string' || raw.author.length > 80)) {
    fail(folder + ': author must be a string of at most 80 characters');
  }
  if (raw.homepage !== undefined) {
    if (typeof raw.homepage !== 'string' || raw.homepage.length > 300) fail(folder + ': homepage must be a string of at most 300 characters');
    let url;
    try { url = new URL(raw.homepage); } catch { fail(folder + ': homepage must be a valid URL'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') fail(folder + ': homepage must use http or https');
  }
  return {
    id: raw.id,
    name: raw.name,
    version: raw.version,
    description: typeof raw.description === 'string' ? raw.description : '',
    author: typeof raw.author === 'string' ? raw.author : '',
    homepage: raw.homepage,
    styles,
  };
}

async function collectFiles(directory, prefix = '', files = new Map()) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.name.startsWith('.')) fail('Hidden files are not allowed in plugin folders: ' + relative);
    if (relative.includes('\\')) fail('Plugin file names must not contain backslashes: ' + relative);
    if (entry.isSymbolicLink()) fail('Symbolic links are not allowed in plugin folders: ' + relative);
    if (entry.isDirectory()) {
      await collectFiles(absolute, relative, files);
    } else if (entry.isFile()) {
      const data = await readFile(absolute);
      files.set(relative, data);
    } else {
      fail('Unsupported file type in plugin folder: ' + relative);
    }
  }
  return files;
}

async function main() {
  await mkdir(archiveRoot, { recursive: true });
  const entries = await readdir(examplesRoot, { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
  if (!folders.length) fail('No plugin examples found in ' + examplesRoot);
  const seenIds = new Map();
  const catalogPlugins = [];
  const builtArchives = [];
  for (const folder of folders) {
    const directory = path.join(examplesRoot, folder.name);
    const manifestBytes = await readFile(path.join(directory, 'plugin.json'));
    let raw;
    try {
      raw = JSON.parse(manifestBytes.toString('utf8'));
    } catch (error) {
      fail(folder.name + ': plugin.json is not valid JSON: ' + error.message);
    }
    const manifest = normalizeManifest(raw, folder.name);
    if (seenIds.has(manifest.id)) fail('Duplicate example plugin id "' + manifest.id + '" (' + seenIds.get(manifest.id) + ', ' + folder.name + ')');
    seenIds.set(manifest.id, folder.name);
    const files = await collectFiles(directory);
    const mainPath = checkRelativePath(raw.main, folder.name + ': main');
    if (!files.has(mainPath)) fail(folder.name + ': main file is missing: ' + mainPath);
    for (const style of manifest.styles) if (!files.has(style)) fail(folder.name + ': style file is missing: ' + style);
    if (files.size > 200) fail(folder.name + ': too many files (max 200)');
    let totalBytes = 0;
    for (const [relative, data] of files) {
      checkRelativePath(relative, folder.name + ': file path');
      totalBytes += data.length;
      if (totalBytes > 16 * 1024 * 1024) fail(folder.name + ': plugin files exceed 16 MB');
    }
    const archive = {};
    for (const [relative, data] of files) archive[relative] = new Uint8Array(data);
    const zip = zipSync(archive, { level: 9, mtime: FIXED_MTIME });
    if (zip.length > 16 * 1024 * 1024) fail(folder.name + ': archive exceeds 16 MB');
    const fileName = manifest.id + '-' + manifest.version + '.zip';
    builtArchives.push({ fileName, zip });
    const item = {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
    };
    if (manifest.homepage) item.homepage = manifest.homepage;
    item.download = 'plugins/' + fileName;
    item.sha256 = sha256(zip);
    catalogPlugins.push(item);
  }
  catalogPlugins.sort((a, b) => a.id.localeCompare(b.id));
  const existing = await readdir(archiveRoot);
  for (const name of existing) {
    if (name.endsWith('.zip') && !builtArchives.some((archive) => archive.fileName === name)) {
      await unlink(path.join(archiveRoot, name));
    }
  }
  for (const archive of builtArchives) {
    await writeFile(path.join(archiveRoot, archive.fileName), archive.zip);
  }
  const catalog = { schemaVersion: 1, name: 'OFMP 示例插件源', plugins: catalogPlugins };
  const catalogText = JSON.stringify(catalog, null, 2) + '\n';
  if (Buffer.byteLength(catalogText) > 1024 * 1024) fail('catalog.json exceeds 1 MB');
  await writeFile(catalogPath, catalogText);
  console.log('Built plugin store: ' + path.relative(repoRoot, catalogPath));
  for (const item of catalogPlugins) {
    console.log('  ' + item.id + ' v' + item.version + ' -> ' + item.download + ' (' + item.sha256.slice(0, 12) + '…)');
  }
}

main().catch((error) => {
  console.error('Could not build the plugin store: ' + error.message);
  process.exitCode = 1;
});
