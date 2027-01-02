import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { api } from '@/api/client';
import { useRestoreSetting, useSettingHistory, useSettingHistorySettings } from '@/api/settingHistory';
import type { SettingHistoryItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { ExportCsvButton } from '@/components/TableStandard';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { fmtDateTime } from '@/lib/time';
import { RESTORE_PATH, RESTORE_READ_PATH, restoreBody, restoreChanges, sectionKeys } from '@/lib/settingHistory';

const show = (v: unknown) => (v === undefined || v === null ? '-' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The confirm step of a restore: what it changes against the setting in force, then the reason. The save is the setting's own (reason, step-up, If-Match, audit). */
function RestoreDialog({ item, path, settingKey, onClose }: { item: SettingHistoryItem; path: string; settingKey: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const readPath = RESTORE_READ_PATH[settingKey] ?? path;
  const cur = useQuery({ queryKey: ['setting-history-current', readPath], queryFn: () => api.get<Record<string, unknown>>(readPath) });
  const restore = useRestoreSetting();
  const body = cur.data ? restoreBody(cur.data, item.before as Record<string, unknown> | null, settingKey) : null;
  const changes = cur.data && body ? restoreChanges(cur.data, body, settingKey) : [];
  const ready = !!cur.data && !!body && changes.length > 0;
  return (
    <FormDialog open onClose={onClose} testid="sh-dialog" title={t('sh.restore_title')} busy={restore.isPending} disabled={!ready}
      error={restore.isError ? errText(restore.error, t) : null}
      onSubmit={(reason) => restore.mutate({ key: settingKey, path, body: (c) => restoreBody(c, item.before as Record<string, unknown> | null, settingKey) ?? {}, reason: `${t('sh.restore_reason', { id: item.id })} ${reason}`.slice(0, 900) }, { onSuccess: () => { toast(t('settings.audited')); onClose(); } })}>
      <p className="text-sm text-mute">{t('sh.restore_note')}</p>
      {!cur.data && <QueryFallback queries={[cur]} testid="sh-current-loading" />}
      {cur.data && !body && <p role="alert" className="text-sm text-lateInk" data-testid="sh-shape">{t('sh.restore_shape')}</p>}
      {cur.data && body && changes.length === 0 && <p className="text-sm" data-testid="sh-same">{t('sh.restore_same')}</p>}
      {ready && (
        <ul className="mono space-y-1 text-xs" data-testid="sh-diff" aria-label={t('sh.restore_changes')}>
          {changes.map((c) => <li key={c.field}>{c.field}: {show(c.before)} → {show(c.after)}</li>)}
        </ul>
      )}
    </FormDialog>
  );
}

/**
 * History of the settings of one section (SL-4, migration 0940, contract 0.15.940): who changed each setting, when, why and from what to what, read from the audit rows the saves
 * already write. A System Admin can restore a row through the setting's own save (reason, step-up, If-Match, a new audit row), on the Security tab too: the restore is the same
 * save the tab's own screen uses, with the same step-up, reason and audit, so no right is widened.
 */
export function SettingHistory({ tab, section }: { tab: string; section: string }) {
  const { t, i18n } = useTranslation();
  const keys = sectionKeys(tab, section);
  const cfg = useSettingHistorySettings();
  const me = useMe(true);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const [item, setItem] = useState<SettingHistoryItem | null>(null);
  const key = keys[Math.min(pick, keys.length - 1)];
  const q = useSettingHistory(key, open);
  if (keys.length === 0 || !cfg.data?.enabled) return null;
  const canRestore = cfg.data.restore && !!me.data?.is_system_admin && !!key && !!RESTORE_PATH[key];
  const label = t('sh.open');
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  return (
    <div className="mb-3" data-testid="sh-panel">
      <Tip text={t('sh.open_tip')}>
        <button type="button" className="btn" data-testid="sh-open" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
          <History size={14} aria-hidden /> {label}
        </button>
      </Tip>
      {open && (
        <fieldset className="mt-2 space-y-2 rounded-md border border-line p-3" data-testid="sh-body">
          <legend className="px-1 text-sm font-semibold">{t('sh.title')}</legend>
          <p className="text-xs text-mute">{t('sh.note')}</p>
          {keys.length > 1 && (
            <div className="flex flex-wrap gap-1" role="group" aria-label={t('sh.setting')}>
              {keys.map((k, i) => <button key={k} type="button" className={`btn ${i === pick ? 'btn-accent' : ''}`} data-testid={`sh-key-${k}`} aria-pressed={i === pick} onClick={() => setPick(i)}><span className="mono text-xs">{k}</span></button>)}
            </div>
          )}
          {keys.length === 1 && <p className="mono text-xs text-mute">{key}</p>}
          {q.data && q.data.items.length > 0 && (
            <ExportCsvButton testid="sh-export" name={`setting-history-${key}`}
              head={[t('sh.col_at'), t('sh.col_actor'), t('changeLog.reason'), t('sh.col_field'), t('sh.col_before'), t('sh.col_after')]}
              rows={() => q.data.items.flatMap((it) => it.changes.map((c) => [it.at, it.actor ? `${it.actor.display_name}${it.actor.employee_id ? ` (${it.actor.employee_id})` : ''}` : '-', it.reason ?? '', c.field, show(c.before), show(c.after)]))}
              label={t('sh.export')} />
          )}
          {!q.data ? <QueryFallback queries={[q]} testid="sh-loading" /> : q.data.items.length === 0 ? (
            <p className="text-sm text-mute" data-testid="sh-empty">{t('sh.empty')}</p>
          ) : (
            <ul className="space-y-2" aria-label={t('sh.title')}>
              {q.data.items.map((it) => {
                const restorable = canRestore && !!it.before;
                return (
                  <li key={it.id} className="rounded border border-line p-2 text-sm" data-testid="sh-row">
                    <div className="flex flex-wrap items-center gap-x-3 text-xs text-mute">
                      <span className="mono">{fmtDateTime(it.at, lang)}</span>
                      <span>{it.actor ? `${it.actor.display_name}${it.actor.employee_id ? ` (${it.actor.employee_id})` : ''}` : '-'}</span>
                      {restorable && (
                        <Tip text={t('sh.restore_tip')}>
                          <button type="button" className="btn ms-auto" data-testid={`sh-restore-${it.id}`} aria-label={t('sh.restore_aria', { id: it.id })} onClick={() => setItem(it)}>{t('sh.restore')}</button>
                        </Tip>
                      )}
                    </div>
                    <div>{t('changeLog.reason')}: {it.reason ?? '-'}</div>
                    <ul className="mono text-xs">
                      {it.changes.map((c) => <li key={c.field}>{c.field}: {show(c.before)} → {show(c.after)}</li>)}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      )}
      {item && key && RESTORE_PATH[key] && <RestoreDialog item={item} path={RESTORE_PATH[key]} settingKey={key} onClose={() => setItem(null)} />}
    </div>
  );
}
