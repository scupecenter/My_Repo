import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { useSharedTemplateOps, useSharedTemplates } from '@/api/recordTemplates';
import { useToast } from './Toast';

/**
 * Item 26, Settings > Interface > Shared templates: the administrator's list of the shared record templates of one register, to rename or hide each (a hidden one is
 * never deleted). Every change is saved with a reason through the same routines as the record form (admin.settings check, audit).
 */
export function SharedTemplatesAdmin({ can }: { can: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const defs = useRegisterDefs();
  const [key, setKey] = useState('');
  const list = useSharedTemplates(key, !!key);
  const ops = useSharedTemplateOps(key);
  const [names, setNames] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const regs = (defs.data ?? []).filter((d) => d.enabled !== false);
  const ok = can && reason.trim().length >= 3;
  const done = (msg: string) => { setReason(''); setNames({}); toast(msg, 'ok'); };
  return (
    <div className="space-y-2" data-testid="shared-admin">
      <label className="block text-sm font-semibold">{t('recTpl.admin_register')}
        <select className="input mt-1 w-auto font-normal" value={key} data-testid="shared-admin-register" onChange={(e) => setKey(e.target.value)}>
          <option value="">—</option>
          {regs.map((d) => <option key={d.register_key} value={d.register_key}>{(i18n.language === 'ar' && d.name_ar) || d.name_en}</option>)}
        </select>
      </label>
      {!!key && list.isSuccess && !list.data.length && <p className="text-sm text-mute" data-testid="shared-admin-empty">{t('recTpl.admin_none')}</p>}
      {!!key && !!list.data?.length && (
        <>
          <label className="block text-sm font-semibold">{t('recTpl.reason')}
            <input className="input mt-1 w-full font-normal" maxLength={900} value={reason} data-testid="shared-admin-reason" onChange={(e) => setReason(e.target.value)} />
          </label>
          <ul className="space-y-1">
            {list.data.map((x) => {
              const nm = (names[x.id] ?? x.name).trim();
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-2" data-testid={`shared-admin-row-${x.id}`}>
                  <input className="input w-56 py-1 text-sm" maxLength={60} value={names[x.id] ?? x.name} aria-label={t('recTpl.name')} data-testid={`shared-admin-name-${x.id}`}
                    onChange={(e) => setNames((n) => ({ ...n, [x.id]: e.target.value }))} />
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`shared-admin-rename-${x.id}`} title={t('recTpl.rename_hint')}
                    disabled={!ok || !nm || nm === x.name || ops.save.isPending}
                    onClick={() => ops.save.mutate({ id: x.id, register_key: key, name: nm, record_type: x.record_type ?? null, data: x.data, reason: reason.trim() }, {
                      onSuccess: () => done(t('recTpl.renamed')), onError: (e) => toast(e.status === 409 ? t('recTpl.exists') : t('common.error'), 'err') })}>{t('recTpl.rename')}</button>
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`shared-admin-hide-${x.id}`} title={t('recTpl.hide_hint')} disabled={!ok || ops.archive.isPending}
                    onClick={() => ops.archive.mutate({ id: x.id, reason: reason.trim() }, { onSuccess: () => done(t('recTpl.shared_hidden')), onError: () => toast(t('common.error'), 'err') })}>{t('recTpl.hide')}</button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
