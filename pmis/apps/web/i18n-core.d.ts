/** SKILLS-FIX-20261218-18: the signed-out language core, extracted from src/i18n/en.json/ar.json at build time by the i18nCore plugin in vite.config.ts. This ambient declaration sits at the app root (listed in tsconfig include), not under src/: nothing imports a .d.ts, so under src/ it reads as an orphan module to the dependency-graph gate. */
declare module 'virtual:i18n-core' {
  export const coreEn: Record<string, unknown>;
  export const coreAr: Record<string, unknown>;
}
