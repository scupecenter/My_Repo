import { useTranslation } from 'react-i18next';
import { useRecordSummary } from '@/api/drillDown';

/**
 * C1-4 (migration 10263): a record summary before opening it — the tooltip card. Hover a report
 * row (long-press on mobile) shows the source record's name, key fields, state and last update, at
 * most 5 values, with the health badge (M5-6, when it lands) and the link state (L3). A record the
 * caller may not read answers 404, and the card stays hidden (null on error — never an error box).
 */
export function RecordSummary({ kind, id, registerKey }: { kind: string; id: string; registerKey?: string | null }) {
  const { t } = useTranslation();
  const summary = useRecordSummary(kind, id, registerKey ?? null);
  if (summary.isError || !summary.data) return null;
  const s = summary.data;
  return (
    <div className="space-y-1 rounded border border-line bg-surface p-3 text-sm shadow" data-testid="record-summary">
      <p className="font-bold">{s.name}</p>
      {s.state && <p className="text-mute">{t('reports.drill_down.state')}: {s.state}</p>}
      {s.fields.map((f) => (
        <p key={f.key}><span className="text-mute">{f.label}: </span>{String(f.value)}</p>
      ))}
      {s.updated_at && <p className="text-xs text-mute">{t('reports.drill_down.updated')}: {new Date(s.updated_at).toLocaleString()}</p>}
      {s.health && (
        <p><span className="rounded border border-line px-1 text-xs" data-testid="record-summary-health">{s.health.label}</span></p>
      )}
      {s.links && s.links.total > 0 && (
        <p className="text-xs text-mute" data-testid="record-summary-links">
          {t('reports.drill_down.links')}: {s.links.groups.map((g) => `${g.group} (${g.count})`).join(', ')}
        </p>
      )}
    </div>
  );
}
