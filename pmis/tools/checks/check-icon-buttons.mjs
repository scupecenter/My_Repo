#!/usr/bin/env node
// SKILLS-FIX-20261218-11: every icon-only <button> in the web app must carry an
// accessible name (aria-label or aria-labelledby). The typed ui/IconButton
// already forces aria-label at compile time; this gate covers the raw
// <button> elements, which are the overwhelming majority. A button counts as
// icon-only when, after removing icon components, <svg> blocks, aria-hidden
// spans and icon ternaries, nothing renderable remains — a text child or a
// {t(...)} / {label} expression is an accessible name and passes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export function findUnnamedIconButtons(source) {
  const found = [];
  const re = /<button\b/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote = null;
    while (i < source.length) {
      const c = source[i];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
      i += 1;
    }
    const attrs = source.slice(m.index + m[0].length, i);
    if (attrs.trimEnd().endsWith('/')) continue;
    const end = source.indexOf('</button>', i);
    if (end < 0) continue;
    const inner = source.slice(i + 1, end);
    if (!/<[A-Z][A-Za-z0-9]*\b|<svg\b/.test(inner)) continue;
    const rest = inner
      .replace(/<svg\b[\s\S]*?<\/svg>/g, '')
      .replace(/<[A-Z][A-Za-z0-9]*\b[^>]*\/>/g, '')
      .replace(/<span\b[^>]*aria-hidden[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/\{[^{}]*\?\s*:\s*\}/g, '')
      .replace(/\{\s*' '\s*\}|\{\s*" "\s*\}/g, '')
      .trim();
    if (rest !== '') continue;
    if (/aria-label|aria-labelledby/.test(attrs)) continue;
    found.push({ line: source.slice(0, m.index).split('\n').length, inner: inner.trim().slice(0, 80) });
  }
  return found;
}

export function countIconButtons(source) {
  // Same detection as findUnnamedIconButtons, counting every icon-only button.
  let total = 0;
  const re = /<button\b/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote = null;
    while (i < source.length) {
      const c = source[i];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
      i += 1;
    }
    const attrs = source.slice(m.index + m[0].length, i);
    if (attrs.trimEnd().endsWith('/')) continue;
    const end = source.indexOf('</button>', i);
    if (end < 0) continue;
    const inner = source.slice(i + 1, end);
    if (!/<[A-Z][A-Za-z0-9]*\b|<svg\b/.test(inner)) continue;
    const rest = inner
      .replace(/<svg\b[\s\S]*?<\/svg>/g, '')
      .replace(/<[A-Z][A-Za-z0-9]*\b[^>]*\/>/g, '')
      .replace(/<span\b[^>]*aria-hidden[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/\{[^{}]*\?\s*:\s*\}/g, '')
      .replace(/\{\s*' '\s*\}|\{\s*" "\s*\}/g, '')
      .trim();
    if (rest === '') total += 1;
  }
  return total;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'mocks' && name !== 'node_modules') walk(p, out);
    } else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(p);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? 'pmis/apps/web/src';
  let iconOnly = 0;
  const failures = [];
  for (const file of walk(root)) {
    const source = readFileSync(file, 'utf8');
    iconOnly += countIconButtons(source);
    for (const f of findUnnamedIconButtons(source)) {
      failures.push(`${relative(process.cwd(), file)}:${f.line} icon-only button without aria-label: ${f.inner}`);
    }
  }
  if (failures.length > 0) {
    console.error(`check-icon-buttons: ${failures.length} unnamed icon-only button(s) of ${iconOnly} icon-only:`);
    for (const f of failures) console.error(`  ${f}`);
    console.error('Give it an aria-label (or use ui/IconButton, whose type requires one).');
    process.exit(1);
  }
  console.log(`check-icon-buttons: ${iconOnly} icon-only buttons, all with an accessible name.`);
}
