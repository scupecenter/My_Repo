#!/usr/bin/env node
// Settings-controller confinement gate.
//
// Every controller that serves a settings route lives under
// pmis/apps/api/src/settings/: a @Controller prefix of 'settings' or
// 'settings/...', or any @Get/@Post/@Put/@Patch/@Delete literal path of
// 'settings' or 'settings/...' under an empty prefix. The two abstract
// settings bases (SettingsDocumentController, VersionedSettingController)
// live there too, and no *settings.controller.ts file sits outside it.
// Routes and permissions are untouched by the confinement; this gate only
// stops a settings controller from being added back outside settings/.
//
// Run from the repository root:
//   node pmis/tools/checks/check-settings-controllers.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SETTINGS_BASES = ['SettingsDocumentController', 'VersionedSettingController'];

function isSettingsPath(path) {
  return path === 'settings' || path.startsWith('settings/');
}

/** entries: [{ path, content }] with path relative to pmis/apps/api/src. */
export function findViolations(entries) {
  const violations = [];
  for (const { path, content } of entries) {
    if (path.startsWith('settings/')) continue;
    if (path.endsWith('settings.controller.ts')) {
      violations.push(`${path}: settings controller file outside settings/`);
    }
    for (const base of SETTINGS_BASES) {
      if (new RegExp(`export abstract class ${base}\\b`).test(content)) {
        violations.push(`${path}: ${base} defined outside settings/`);
      }
    }
    const controllerRe = /@Controller\(([^)]*)\)\s*(?:@\w+\([^)]*\)\s*)*export class (\w+)/g;
    let match;
    while ((match = controllerRe.exec(content)) !== null) {
      const prefixMatch = match[1].match(/'([^']*)'|"([^"]*)"/);
      const prefix = prefixMatch ? (prefixMatch[1] ?? prefixMatch[2] ?? '') : '';
      const rest = content.slice(controllerRe.lastIndex);
      const next = rest.indexOf('@Controller(');
      const segment = next === -1 ? rest : rest.slice(0, next);
      const routes = [...segment.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)'|"([^"]*)"|)/g)]
        .map((r) => [r[1], r[2] ?? r[3] ?? '']);
      const settingsRoutes = routes
        .map(([verb, route]) => [verb, [prefix, route].filter(Boolean).join('/')])
        .filter(([, full]) => isSettingsPath(full));
      if (isSettingsPath(prefix) || settingsRoutes.length > 0) {
        const detail = isSettingsPath(prefix)
          ? `@Controller('${prefix}')`
          : settingsRoutes.map(([verb, full]) => `@${verb}('${full}')`).join(', ');
        violations.push(`${path}: ${match[2]} serves settings routes outside settings/ (${detail})`);
      }
    }
  }
  return violations;
}

function listEntries(root) {
  const src = join(root, 'pmis', 'apps', 'api', 'src');
  const entries = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (name.name.endsWith('.ts')) {
        entries.push({
          path: relative(src, full).split(sep).join('/'),
          content: readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(src);
  return entries;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? process.cwd();
  const violations = findViolations(listEntries(root));
  if (violations.length > 0) {
    console.error(`Settings-controller confinement FAILED (${violations.length}):`);
    for (const violation of violations) console.error(`- ${violation}`);
    console.error('Move the controller under pmis/apps/api/src/settings/ (routes unchanged).');
    process.exit(1);
  }
  console.log('Settings-controller confinement passed: every settings controller is inside settings/.');
}
