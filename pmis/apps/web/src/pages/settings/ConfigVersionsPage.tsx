import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfigVersion, useConfigVersionAct, useConfigVersionCatalogue, useConfigVersionDiff, useConfigVersionList } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

/**
 * The shared versions panel (U-11): the versions of one (kind, key), the draft editor, compare, publish, discard and restore. Any screen that owns a new
 * configuration kind can mount it with its kind and key. Writes send the head version last read as If-Match.
 */
export function ConfigVersionsPanel({ kind, keyName }: { kind: string; keyName: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useConfigVersionList(kind, keyName);
  const act = useConfigVersionAct();
  const [view, setView] = useState<number | null>(null);
  const [cmp, setCmp] = useState(false);
  const [json, setJson] = useState('{}');
  const [reason, setReason] = useState('');
  const published = list.data?.items.find((i) => i.state === 'published')?.version ?? null;
  const draft = list.data?.items.find((i) => i.state === 'draft')?.version ?? null;
  const one = useConfigVersion(kind, keyName, view);
  const diff = useConfigVersionDiff(kind, keyName, cmp && published !== null ? published : null, cmp ? view : null);
  if (!list.data) return <QueryFallback queries={[list]} testid="cv-loading" />;
  const head = list.data.head_version;
  let payload: Record<string, unknown> | null = null;
  try { const p: unknown = JSON.parse(json); if (p && typeof p === 'object' && !Array.isArray(p)) payload = p as Record<string, unknown>; } catch { payload = null; }
  const ok = reason.trim().length >= 3 && !act.isPending;
  const run = (a: Parameters<typeof act.mutate>[0], done?: () => void) => act.mutate(a, {
    onSuccess: () => { setReason(''); done?.(); },
    onError: (e) => toast((e as { status?: number }).status === 412 ? t('configVersions.stale') : errText(e, t), 'err'),
  });
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="cv-panel">
      <h3 className="font-semibold" dir="ltr">{kind} / {keyName}</h3>
      <p className="text-sm text-mute">{t('configVersions.head')}: {head} · {t('configVersions.published')}: {published ?? t('configVersions.none')} · {t('configVersions.draft')}: {draft ?? t('configVersions.none')}</p>
      <ul className="space-y-1 text-sm" data-testid="cv-versions">
        {list.data.items.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center gap-3" data-testid={`cv-row-${v.version}`}>
            <span className="font-semibold">v{v.version}</span>
            <span>{t(`configVersions.state.${v.state}`)}</span>
            <span className="text-mute">{v.reason}</span>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid={`cv-view-${v.version}`} onClick={() => { setView(v.version); setCmp(false); }}>{t('configVersions.view')}</button>
            <button type="button" className="btn px-2 py-1 text-xs" disabled={!ok} data-testid={`cv-restore-${v.version}`} onClick={() => run({ op: 'restore', kind, key: keyName, head, version: v.version, reason: reason.trim() })}>{t('configVersions.restore')}</button>
          </li>
        ))}
      </ul>
      {view !== null && (
        <div className="rounded bg-hover p-2 text-sm" data-testid="cv-detail">
          {one.data ? <pre className="max-h-48 overflow-auto text-xs" dir="ltr">{JSON.stringify(one.data.payload, null, 2)}</pre> : <QueryFallback queries={[one]} testid="cv-detail-loading" />}
          {published !== null && view !== published && <button type="button" className="btn mt-2 px-2 py-1 text-xs" data-testid="cv-compare" onClick={() => setCmp(true)}>{t('configVersions.compare')}</button>}
          {cmp && diff.data && (
            diff.data.changes.length === 0 ? <p data-testid="cv-nodiff">{t('configVersions.no_changes')}</p> : (
              <ul className="mt-2 space-y-0.5 text-xs" data-testid="cv-diff" dir="ltr">
                {diff.data.changes.map((c) => <li key={c.path}>{t(`configVersions.${c.change}`)} {c.path}: {JSON.stringify(c.before)} {'->'} {JSON.stringify(c.after)}</li>)}
              </ul>
            )
          )}
        </div>
      )}
      <div className="space-y-2">
        <textarea className="input w-full font-mono text-xs" rows={4} dir="ltr" value={json} aria-label={t('configVersions.payload')} data-testid="cv-json" onChange={(e) => setJson(e.target.value)} />
        {payload === null && <p className="text-xs text-err">{t('configVersions.bad_json')}</p>}
        <input className="input w-full" value={reason} placeholder={t('configVersions.reason')} aria-label={t('configVersions.reason')} data-testid="cv-reason" onChange={(e) => setReason(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={!ok || payload === null} data-testid="cv-save" onClick={() => payload && run({ op: 'draft', kind, key: keyName, head, payload, reason: reason.trim() })}>{t('configVersions.save_draft')}</button>
          <button type="button" className="btn" disabled={!ok || draft === null} data-testid="cv-publish" onClick={() => run({ op: 'publish', kind, key: keyName, head, reason: reason.trim() })}>{t('configVersions.publish')}</button>
          <button type="button" className="btn" disabled={!ok || draft === null} data-testid="cv-discard" onClick={() => run({ op: 'discard', kind, key: keyName, head, reason: reason.trim() })}>{t('configVersions.discard')}</button>
        </div>
      </div>
    </section>
  );
}

/** Settings, Data, Config versions (admin only; contract 0.15.3952, migration 3952, U-11): the catalogue of versioned keys and the shared panel. */
export function ConfigVersionsPage() {
  const { t } = useTranslation();
  const cat = useConfigVersionCatalogue();
  const [kind, setKind] = useState('');
  const [key, setKey] = useState('');
  const [open, setOpen] = useState<{ kind: string; key: string } | null>(null);
  if (!cat.data) return <QueryFallback queries={[cat]} testid="cvp-loading" />;
  return (
    <section className="space-y-4" data-testid="config-versions-page">
      <header>
        <h2 className="text-lg font-semibold">{t('configVersions.title')}</h2>
        <p className="text-sm text-mute">{t('configVersions.intro')}</p>
      </header>
      {cat.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="cvp-empty">{t('configVersions.empty')}</p> : (
        <ul className="space-y-1 text-sm" data-testid="cvp-list">
          {cat.data.items.map((i) => (
            <li key={`${i.kind}/${i.key}`} className="flex flex-wrap items-center gap-3">
              <span dir="ltr" className="font-semibold">{i.kind} / {i.key}</span>
              <span className="text-mute">{t('configVersions.published')}: {i.published_version ?? t('configVersions.none')} · {t('configVersions.draft')}: {i.draft_version ?? t('configVersions.none')}</span>
              <button type="button" className="btn px-2 py-1 text-xs" data-testid={`cvp-open-${i.kind}-${i.key}`} onClick={() => setOpen({ kind: i.kind, key: i.key })}>{t('configVersions.open')}</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" dir="ltr" value={kind} placeholder={t('configVersions.kind')} aria-label={t('configVersions.kind')} data-testid="cvp-kind" onChange={(e) => setKind(e.target.value)} />
        <input className="input" dir="ltr" value={key} placeholder={t('configVersions.key')} aria-label={t('configVersions.key')} data-testid="cvp-key" onChange={(e) => setKey(e.target.value)} />
        <button type="button" className="btn" disabled={!/^[a-z][a-z0-9_.]{1,60}$/.test(kind) || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(key)} data-testid="cvp-go" onClick={() => setOpen({ kind, key })}>{t('configVersions.open')}</button>
      </div>
      {open && <ConfigVersionsPanel key={`${open.kind}/${open.key}`} kind={open.kind} keyName={open.key} />}
    </section>
  );
}
