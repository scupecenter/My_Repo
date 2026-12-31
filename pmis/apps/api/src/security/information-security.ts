// FEAT-23: information security rules. Pure mirrors of the SQL doors:
// a fingerprint keeps one row per weakness, due date follows severity,
// a fixed item needs verification, and scan reports in JSON, CSV or
// SARIF shape normalize to the same import items.

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export interface VulnerabilityItem {
  source: string; asset_code: string; title: string; external_id: string;
  severity: Severity; state: 'open' | 'fixed';
}

export const DAYS_BY_SEVERITY: Record<Severity, number> = {
  critical: 7, high: 30, medium: 90, low: 180,
};

export function dueDate(severity: Severity, from: string): string {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + DAYS_BY_SEVERITY[severity]);
  return d.toISOString().slice(0, 10);
}

export function fingerprint(item: VulnerabilityItem): string {
  return [item.source, item.asset_code, item.title.trim(), item.external_id]
    .map((s) => s.toLowerCase()).join('|');
}

export function dedupeItems(items: VulnerabilityItem[]): VulnerabilityItem[] {
  const seen = new Map<string, VulnerabilityItem>();
  for (const item of items) seen.set(fingerprint(item), item);
  return [...seen.values()];
}

export function canVerify(state: string): boolean {
  return state === 'fixed';
}

export function exceptionExpired(
  item: { state: string; exceptionUntil: string | null }, today: string): boolean {
  return item.state === 'exception' && item.exceptionUntil !== null
    && item.exceptionUntil < today;
}

function severityOf(value: unknown): Severity {
  const v = String(value ?? 'medium').toLowerCase();
  if (v === 'critical' || v === 'error') return v === 'error' ? 'high' : 'critical';
  if (v === 'high' || v === 'warning') return v === 'warning' ? 'medium' : 'high';
  if (v === 'low' || v === 'note' || v === 'none') return 'low';
  return 'medium';
}

export function parseScanReport(
  format: 'json' | 'csv' | 'sarif', content: string, source: string,
): VulnerabilityItem[] {
  if (format === 'csv') {
    const lines = content.split(/\r?\n/).filter((l) => l.trim() !== '');
    const head = (lines[0] ?? '').split(',').map((h) => h.trim().toLowerCase());
    return dedupeItems(lines.slice(1).map((line) => {
      const cells = line.split(',').map((c) => c.trim());
      const get = (name: string) => cells[head.indexOf(name)] ?? '';
      return {
        source, asset_code: get('asset_code'), title: get('title'),
        external_id: get('external_id') || get('id'),
        severity: severityOf(get('severity')),
        state: get('state') === 'fixed' ? 'fixed' as const : 'open' as const,
      };
    }).filter((i) => i.title !== ''));
  }
  const parsed = JSON.parse(content) as Record<string, unknown>;
  if (format === 'sarif') {
    const runs = Array.isArray(parsed.runs) ? parsed.runs : [];
    const items: VulnerabilityItem[] = [];
    for (const run of runs as Array<Record<string, unknown>>) {
      const results = Array.isArray(run.results) ? run.results : [];
      for (const r of results as Array<Record<string, unknown>>) {
        const message = (r.message ?? {}) as Record<string, unknown>;
        const locations = Array.isArray(r.locations) ? r.locations : [];
        const first = (locations[0] ?? {}) as Record<string, unknown>;
        const physical = (first.physicalLocation ?? {}) as Record<string, unknown>;
        const artifact = (physical.artifactLocation ?? {}) as Record<string, unknown>;
        items.push({
          source, asset_code: String(artifact.uri ?? ''),
          title: String(message.text ?? r.ruleId ?? ''),
          external_id: String(r.ruleId ?? ''),
          severity: severityOf(r.level), state: 'open',
        });
      }
    }
    return dedupeItems(items.filter((i) => i.title !== ''));
  }
  const raw = Array.isArray(parsed) ? parsed
    : Array.isArray(parsed.items) ? parsed.items : [];
  return dedupeItems((raw as Array<Record<string, unknown>>).map((r) => ({
    source: String(r.source ?? source),
    asset_code: String(r.asset_code ?? ''),
    title: String(r.title ?? ''),
    external_id: String(r.external_id ?? r.id ?? ''),
    severity: severityOf(r.severity),
    state: r.state === 'fixed' ? 'fixed' as const : 'open' as const,
  })).filter((i) => i.title !== ''));
}
