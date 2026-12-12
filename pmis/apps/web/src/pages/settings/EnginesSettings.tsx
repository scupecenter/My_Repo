import { useTranslation } from 'react-i18next';
import { useAttachmentProfiles, useContractSchemas, useEngineStatus, useLabels, useScoreProfiles, useSearchCorpora } from '@/api/engines';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Data > Engines: the complete search, scoring, validation, labels and attachments
 * engine settings in one clear bilingual screen. Each engine shows its live status and how many
 * corpora, profiles, schemas, labels and attachment profiles the admin has registered; nothing
 * is on by itself — an admin registers data here through the engines door, no coding needed.
 */
export function EnginesSettings() {
  const { t } = useTranslation();
  const status = useEngineStatus();
  const corpora = useSearchCorpora();
  const profiles = useScoreProfiles();
  const schemas = useContractSchemas();
  const labels = useLabels();
  const attachments = useAttachmentProfiles();
  const count = (x: unknown): number => {
    if (Array.isArray(x)) return x.length;
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      for (const k of ['items', 'corpora', 'profiles', 'schemas', 'labels', 'entries']) if (Array.isArray(o[k])) return (o[k] as unknown[]).length;
    }
    return 0;
  };
  const rows = [
    { key: 'search', n: count(corpora.data), q: corpora },
    { key: 'scoring', n: count(profiles.data), q: profiles },
    { key: 'validation', n: count(schemas.data), q: schemas },
    { key: 'labels', n: count(labels.data), q: labels },
    { key: 'attachments', n: count(attachments.data), q: attachments },
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="page-engines-settings">
      <div>
        <h2 className="font-bold">{t('enginesSet.title')}</h2>
        <p className="text-sm text-mute">{t('enginesSet.note')}</p>
        <p className="text-xs text-mute">{t('enginesSet.off_by_default')}</p>
      </div>
      {!status.data ? <QueryFallback queries={[status]} testid="engines-set-loading" /> : (
        <p className="text-sm" data-testid="engines-set-status">{t('enginesSet.status')}: {JSON.stringify(status.data)}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <div key={r.key} className="rounded border border-line p-3" data-testid={`engines-set-${r.key}`}>
            <h3 className="font-semibold">{t(`enginesSet.${r.key}`)}</h3>
            <p className="text-sm text-mute">{t(`enginesSet.${r.key}_note`)}</p>
            <p className="text-sm">{r.q.isLoading ? t('enginesSet.loading') : t('enginesSet.registered', { count: r.n })}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
