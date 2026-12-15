import type { SiteListItem } from '@/api/types';

/** The deterministic identity of a mock site, in its own module: warehouseData needs siteMeta and db.ts seeds the warehouse, so defining it in sites.ts (which imports db.ts) closed a db -> warehouseData -> sites -> db cycle. sites.ts re-exports it for existing importers. */
export const REG = ['TR', 'MI', 'WM', 'ZW', 'BG', 'GM', 'SB'];
export const NAMES = ['Souq Al Juma', 'Ain Zara', 'Tajoura', 'Janzour', 'Gargaresh', 'Hay Al Andalus', 'Abu Salim', 'Fashloum', 'Misurata Port', 'Zliten', 'Khoms', 'Gharyan', 'Yefren', 'Nalut', 'Zawia Center', 'Sabratha', 'Derna Road', 'Marj', 'Brak', 'Ubari'];
const SCEN = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'] as const;

const pad = (n: number, w = 12) => String(n).padStart(w, '0');
export const siteIdOf = (i: number) => `50000000-0000-4000-8000-${pad(i + 1)}`;
const progress = (i: number) => (i * 7) % 11; // stages complete

export function siteMeta(i: number) {
  const p = progress(i), region = i % 7;
  const status = p === 10 ? 'completed' : p === 0 && i % 4 === 0 ? 'not_started' : i % 13 === 0 ? 'on_hold' : 'in_progress';
  return {
    i, p, id: siteIdOf(i), region_id: region + 1, code: `${REG[region]}${101 + i}`, name: `${NAMES[i % NAMES.length]} ${1 + Math.floor(i / NAMES.length)}`,
    scenario: SCEN[i % 5], status: status as SiteListItem['overall_status'], cluster: `CL-${REG[region]}-${1 + (i % 3)}`,
  };
}
