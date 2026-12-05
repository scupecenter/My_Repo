import type { WidgetEntry, WidgetKind, WidgetRegistry, WidgetSurface } from "@/api/widgetRegistry";

/**
 * ENG-26: the one engine every widget surface goes through. Switch OFF (or registry not loaded): every list comes back unchanged, so each screen keeps exactly
 * the behaviour it had. Switch ON: the list is put in the registry's order; an item the registry does not know is kept after the known ones in its own
 * order. The engine never hides, adds or opens a widget, so it can never widen what a reader sees; visibility stays with Settings and the caller's rights.
 */
export function registryOn(reg: WidgetRegistry | undefined): reg is WidgetRegistry {
  return !!reg && reg.enabled === true;
}

export function entriesOf(reg: WidgetRegistry | undefined, surface: WidgetSurface, kinds?: WidgetKind[]): WidgetEntry[] {
  if (!reg) return [];
  return reg.entries.filter((e) => e.surface === surface && (!kinds || kinds.includes(e.kind)));
}

export function resolveWidgets<T>(
  reg: WidgetRegistry | undefined,
  surface: WidgetSurface,
  kinds: WidgetKind[],
  items: T[],
  codeOf: (x: T) => string,
): T[] {
  if (!registryOn(reg)) return items;
  const pos = new Map(entriesOf(reg, surface, kinds).map((e, i) => [e.code, i]));
  const known = items.filter((x) => pos.has(codeOf(x))).sort((a, b) => pos.get(codeOf(a))! - pos.get(codeOf(b))!);
  return [...known, ...items.filter((x) => !pos.has(codeOf(x)))];
}

/** The label of a widget in the caller's language, from the registry; the screen's own label is the fallback. */
export function registryLabel(reg: WidgetRegistry | undefined, surface: WidgetSurface, code: string, lang: string, fallback: string): string {
  if (!registryOn(reg)) return fallback;
  const e = reg.entries.find((x) => x.surface === surface && x.code === code);
  return e ? (lang === "ar" && e.label_ar) || e.label_en : fallback;
}
