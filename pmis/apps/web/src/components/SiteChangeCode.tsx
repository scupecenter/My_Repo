import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useChangeSiteCode } from '@/api/adminEdit';
import { ApiError } from '@/api/client';
import type { SiteDetail } from '@/api/types';
import { isAdmin } from '@/lib/perm';
import { taskErrorMessage } from '@/lib/taskErrors';
import { useToast } from './Toast';

/**
 * Contract 0.15.1504 (migration 1591): "Change Site ID". A System Admin who also holds the right sites.edit_site_code (granted to nobody by default) changes the
 * Site ID of the site: a reason and a step-up (the API client runs the step-up), audited, one admin override (kind site_code_change); reversing it is a second
 * change. Records and tasks link by the site's id and are untouched. An active site holding the new Site ID answers 409 duplicate_active_site.
 */
export function SiteChangeCode({ site }: { site: SiteDetail }) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const change = useChangeSiteCode(site.id, site.version);
  const [form, setForm] = useState<{ new_code: string; reason: string } | null>(null);
  const [errors, setErrors] = useState<{ path: string; code: string }[]>([]);
  const allowed = isAdmin(me) && !!me?.effective.grants.some((g) => g.module_key === 'sites.edit_site_code' && (g.action as string) === 'administer');
  if (!allowed) return null;
  const errAt = (p: string) => errors.find((e) => e.path === p);
  const send = () => {
    if (!form) return;
    setErrors([]);
    change.mutate({ new_code: form.new_code.trim(), reason: form.reason.trim() }, {
      onSuccess: () => { setForm(null); toast(t('siteChangeCode.applied')); },
      onError: (err) => {
        const list = err instanceof ApiError && Array.isArray(err.problem.errors) ? (err.problem.errors as { path: string; code: string }[]) : [];
        setErrors(list);
        if (list.length === 0) { const m = taskErrorMessage(t as never, err); if (m) toast(m, 'err'); }
      },
    });
  };
  return (
    <section className="mt-3 rounded-md border border-line p-3 text-sm" aria-label={t('siteChangeCode.title')} data-testid="site-change-code">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold">{t('siteChangeCode.title')}</span>
        <span className="chip" data-testid="site-change-code-current">{site.site_code}</span>
        {!form && <button className="btn ms-auto" data-testid="site-change-code-open" onClick={() => { setErrors([]); setForm({ new_code: '', reason: '' }); }}><KeyRound size={12} className="me-1" aria-hidden />{t('siteChangeCode.open')}</button>}
      </div>
      {form && (
        <div className="mt-3 flex flex-col gap-3" data-testid="site-change-code-form">
          <p className="text-mute">{t('siteChangeCode.note')}</p>
          <label className="flex max-w-sm flex-col gap-1"><span className="text-mute">{t('siteChangeCode.new_code')}</span>
            <input className="input" data-testid="site-change-code-new" value={form.new_code} onChange={(e) => setForm({ ...form, new_code: e.target.value })} aria-invalid={!!errAt('/new_code')} />
            {errAt('/new_code') && <span className="text-xs text-lateInk" role="alert">{t(`siteIdentity.err.${errAt('/new_code')!.code}`, { defaultValue: t('siteIdentity.err.invalid') })}</span>}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input min-w-[16rem] flex-1" aria-label={t('siteIdentity.reason')} placeholder={t('siteIdentity.reason')} data-testid="site-change-code-reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            <button className="btn btn-primary" data-testid="site-change-code-apply" disabled={form.new_code.trim() === '' || form.reason.trim().length < 3 || change.isPending} onClick={send}>{t('siteChangeCode.apply')}</button>
            <button className="btn" data-testid="site-change-code-cancel" onClick={() => { setForm(null); setErrors([]); }}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
