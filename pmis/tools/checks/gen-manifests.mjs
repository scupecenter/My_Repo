#!/usr/bin/env node
// ARC-20 physical split of the two hot files every feature used to edit:
//   apps/web/src/i18n/ar.json + en.json   ->  i18n/ar/<area>.json, i18n/en/<area>.json
//   contracts/openapi.yaml paths section  ->  contracts/paths/<area>.yaml
// The area files are the source a feature edits. This script regenerates the
// monoliths from them (the web loader merges the i18n area files itself via
// import.meta.glob; ar.json/en.json stay as the generated bundle the tests
// and vite core extraction read, and openapi.yaml stays the bundled contract
// every checker reads). --check fails when a monolith is stale or ar/en keys
// diverge. --split re-derives the area files from the monoliths (one-time
// migration and disaster recovery; normal work edits area files only).
//
// Contract path blocks carry a `# arc20-order: N` comment in their area file
// so the bundle reproduces the shipped path order byte for byte; a new path
// takes the next free order number (see --check output when one is missing).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Area of a flat i18n key: the namespace before the first dot. */
export function i18nArea(key) {
  const dot = key.indexOf('.');
  return dot > 0 ? key.slice(0, dot) : key;
}

/** Split a flat catalogue into area -> {key: value}, keys sorted per area. */
export function splitI18n(catalogue) {
  const areas = new Map();
  for (const key of Object.keys(catalogue).sort()) {
    const area = i18nArea(key);
    if (!areas.has(area)) areas.set(area, {});
    areas.get(area)[key] = catalogue[key];
  }
  return areas;
}

/** Merge area catalogues back into one flat catalogue, area/key sorted. */
export function mergeI18n(areas) {
  const out = {};
  for (const area of [...areas.keys()].sort()) {
    for (const key of Object.keys(areas.get(area)).sort()) out[key] = areas.get(area)[key];
  }
  return out;
}

export function i18nManifest(ar, en) {
  const arKeys = Object.keys(ar).sort();
  const enKeys = Object.keys(en).sort();
  return {
    areas: [...new Set(arKeys.map(i18nArea))].sort(),
    only_ar: arKeys.filter((k) => !enKeys.includes(k)),
    only_en: enKeys.filter((k) => !arKeys.includes(k)),
  };
}

/**
 * Split the paths section of an OpenAPI document into area -> blocks.
 * Returns {head, tail, areas: Map<area, [{path, order, text}]>} where head
 * ends with `paths:\n`, tail starts at the next top-level key, and each
 * block text is the verbatim 2-space-indented path entry.
 */
export function splitContract(yamlText) {
  const lines = yamlText.split('\n');
  const pathsAt = lines.findIndex((l) => l === 'paths:');
  if (pathsAt < 0) throw new Error('openapi.yaml has no paths: section');
  let tailAt = lines.length;
  for (let i = pathsAt + 1; i < lines.length; i++) {
    if (/^[A-Za-z][\w-]*:/.test(lines[i])) { tailAt = i; break; }
  }
  const areas = new Map();
  let order = 0;
  let current = null;
  const flush = () => { if (current) { current.text = current.lines.join('\n'); delete current.lines; } };
  for (let i = pathsAt + 1; i < tailAt; i++) {
    const line = lines[i];
    const m = line.match(/^  (\/[^\s:]+):\s*$/);
    if (m) {
      flush();
      const area = m[1].split('/').filter(Boolean)[0] ?? 'root';
      current = { path: m[1], order: order++, lines: [line] };
      if (!areas.has(area)) areas.set(area, []);
      areas.get(area).push(current);
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim() !== '') {
      throw new Error(`unexpected line before first path: ${line}`);
    }
  }
  flush();
  // Trailing blank lines of the last block belong to the section separator.
  for (const blocks of areas.values()) {
    for (const b of blocks) {
      const trailing = b.text.match(/\n+$/);
      b.blankAfter = trailing ? trailing[0].length : 0;
      b.text = b.text.replace(/\n+$/, '');
    }
  }
  return {
    head: lines.slice(0, pathsAt + 1).join('\n') + '\n',
    tail: lines.slice(tailAt).join('\n'),
    areas,
  };
}

/** Render one contract area file: order comment + verbatim path block. */
export function renderContractArea(blocks) {
  return blocks.map((b) => `# arc20-order: ${b.order}${b.blankAfter ? ` blank-after: ${b.blankAfter}` : ''}\n${b.text}`).join('\n') + '\n';
}

/** Parse one contract area file back into blocks. */
export function parseContractArea(text) {
  const blocks = [];
  let current = null;
  for (const line of text.split('\n')) {
    const order = line.match(/^# arc20-order: (\d+)(?: blank-after: (\d+))?$/);
    const path = line.match(/^  (\/[^\s:]+):\s*$/);
    if (order) {
      current = { path: null, order: Number(order[1]), blankAfter: Number(order[2] ?? 0), lines: [] };
      blocks.push(current);
    } else if (path) {
      if (!current || current.path) current = { path: null, order: null, lines: [] }, blocks.push(current);
      current.path = path[1];
      current.lines.push(line);
    } else if (current && current.path) {
      current.lines.push(line);
    }
  }
  for (const b of blocks) { b.text = b.lines.join('\n').replace(/\n+$/, ''); delete b.lines; }
  return blocks.filter((b) => b.path);
}

/** Bundle head + area blocks (in arc20-order) + tail back into openapi.yaml. */
export function bundleContract(head, tail, areas) {
  const blocks = [...areas.values()].flat();
  const missing = blocks.filter((b) => b.order === null);
  if (missing.length) {
    const next = Math.max(-1, ...blocks.map((b) => b.order ?? -1)) + 1;
    throw new Error(`contract path(s) without # arc20-order: ${missing.map((b) => b.path).join(', ')}; assign from ${next}`);
  }
  const seen = new Set();
  for (const b of blocks) {
    if (seen.has(b.order)) throw new Error(`duplicate # arc20-order: ${b.order} (${b.path})`);
    seen.add(b.order);
  }
  blocks.sort((a, b) => a.order - b.order);
  return head + blocks.map((b) => b.text + '\n'.repeat(b.blankAfter ?? 0)).join('\n') + '\n' + tail;
}

export function contractManifest(yamlText) {
  const { areas } = splitContract(yamlText);
  return {
    areas: [...areas.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([area, blocks]) => ({ area, file: `paths/${area}.yaml`, paths: blocks.map((b) => b.path).sort() })),
    path_count: [...areas.values()].reduce((n, b) => n + b.length, 0),
  };
}

function renderJson(obj) { return JSON.stringify(obj, null, 2) + '\n'; }

function readAreas(dir, ext, parse) {
  const areas = new Map();
  if (!existsSync(dir)) return areas;
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(ext)) continue;
    areas.set(file.slice(0, -ext.length), parse(readFileSync(join(dir, file), 'utf8')));
  }
  return areas;
}

function main() {
  const check = process.argv.includes('--check');
  const split = process.argv.includes('--split');
  const i18nDir = join(root, 'apps/web/src/i18n');
  const contractsDir = join(root, 'contracts');
  const problems = [];

  if (split) {
    for (const lang of ['ar', 'en']) {
      const catalogue = JSON.parse(readFileSync(join(i18nDir, `${lang}.json`), 'utf8'));
      const areas = splitI18n(catalogue);
      mkdirSync(join(i18nDir, lang), { recursive: true });
      for (const [area, entries] of areas) {
        writeFileSync(join(i18nDir, lang, `${area}.json`), renderJson(entries));
      }
      console.log(`split ${lang}.json into ${areas.size} area files`);
    }
    const { areas } = splitContract(readFileSync(join(contractsDir, 'openapi.yaml'), 'utf8'));
    mkdirSync(join(contractsDir, 'paths'), { recursive: true });
    for (const [area, blocks] of areas) {
      writeFileSync(join(contractsDir, 'paths', `${area}.yaml`), renderContractArea(blocks));
    }
    console.log(`split openapi.yaml paths into ${areas.size} area files`);
    return;
  }

  // i18n: area files are the source; ar.json/en.json are the generated bundle.
  const catalogues = {};
  for (const lang of ['ar', 'en']) {
    const areas = readAreas(join(i18nDir, lang), '.json', (t) => JSON.parse(t));
    if (!areas.size) { problems.push(`i18n/${lang}/ has no area files; run gen-manifests.mjs --split`); continue; }
    for (const [area, entries] of areas) {
      for (const key of Object.keys(entries)) {
        if (i18nArea(key) !== area) problems.push(`i18n/${lang}/${area}.json holds ${key}, which belongs to area ${i18nArea(key)}`);
      }
    }
    catalogues[lang] = mergeI18n(areas);
    const target = join(i18nDir, `${lang}.json`);
    const rendered = renderJson(catalogues[lang]);
    if (check) {
      if (readFileSync(target, 'utf8') !== rendered) problems.push(`${lang}.json is stale; run node tools/checks/gen-manifests.mjs`);
    } else {
      writeFileSync(target, rendered);
      console.log(`wrote apps/web/src/i18n/${lang}.json from ${areas.size} area files`);
    }
  }
  if (catalogues.ar && catalogues.en) {
    const m = i18nManifest(catalogues.ar, catalogues.en);
    if (m.only_ar.length || m.only_en.length) {
      problems.push(`i18n keys diverge: only ar [${m.only_ar.join(', ')}], only en [${m.only_en.join(', ')}]`);
    }
  }

  // Contracts: paths/<area>.yaml are the source; openapi.yaml is the bundle.
  const openapiPath = join(contractsDir, 'openapi.yaml');
  const current = readFileSync(openapiPath, 'utf8');
  const { head, tail } = splitContract(current);
  const contractAreas = readAreas(join(contractsDir, 'paths'), '.yaml', parseContractArea);
  if (!contractAreas.size) {
    problems.push('contracts/paths/ has no area files; run gen-manifests.mjs --split');
  } else {
    for (const [area, blocks] of contractAreas) {
      for (const b of blocks) {
        const want = b.path.split('/').filter(Boolean)[0] ?? 'root';
        if (want !== area) problems.push(`contracts/paths/${area}.yaml holds ${b.path}, which belongs to area ${want}`);
      }
    }
    try {
      const bundled = bundleContract(head, tail, contractAreas);
      if (check) {
        if (bundled !== current) problems.push('contracts/openapi.yaml is stale; run node tools/checks/gen-manifests.mjs');
      } else if (bundled !== current) {
        writeFileSync(openapiPath, bundled);
        console.log(`wrote contracts/openapi.yaml from ${contractAreas.size} area files`);
      }
    } catch (e) {
      problems.push(e.message);
    }
  }

  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  if (check) console.log('i18n and contract area splits ok (monoliths current)');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
