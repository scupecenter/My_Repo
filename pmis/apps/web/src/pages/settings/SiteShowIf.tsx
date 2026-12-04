import { EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetCustomShowIf, useSetMasterShowIf, useShowIfRules } from '@/api/showIfRules';
import { useRoles } from '@/api/sites';
import { useSiteCustomFields } from '@/api/siteMasterColumns';
import { errText, FormDialog } from '@/components/FormDialog';
import { ShowIfEditor } from '@/components/ShowIfEditor';
import { useToast } from '@/components/Toast';
import { showIfSummary, type ShowIfRule } from '@/lib/showIf';

type Target = { kind: 'master'; ord: number; code: string; label: string } | { kind: 'custom'; id: string; code: string; label: string; version: number };

/**
 * UX-4: the show-if rule of the Site Master columns and of the site custom fields (display only). The Master views and the site forms hide a value when the rule does not
 * hold for the row; the server never reads it for validation, rights, saving or export. Same editor and same reason + audit as the register columns.
 */
export function SiteShowIf({ columns }: { columns: { ord: number; letter: string; header: string; sections: string[] }[] }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const rules = useShowIfRules(true).data;
  const roles = useRoles().data ?? [];
  const custom = (useSiteCustomFields(true).data ?? []).filter((f) => f.is_active !== false);
  const setMaster = useSetMasterShowIf();
  const setCustom = useSetCustomShowIf();
  const [target, setTarget] = useState<Target | null>(null);
  const [rule, setRule] = useState<ShowIfRule>({});
  const [err, setErr] = useState<string | null>(null);
  const editable = columns.filter((c) => !c.sections.includes('status') && c.ord > 4);
  const masterCols = editable.map((c) => ({ code: String(c.ord), label_en: `${c.letter} ${c.header}`, label_ar: null }));
  const customCols = custom.map((f) => ({ code: f.code, label_en: f.label_en ?? f.code, label_ar: f.label_ar ?? null }));
  const open = (tg: Target, cur: ShowIfRule | undefined) => { setErr(null); setRule(cur ?? {}); setTarget(tg); };
  const label = (c: { label_en?: string; label_ar?: string | null }) => (i18n.language === 'ar' && c.label_ar) || c.label_en || '';
  const done = { onSuccess: () => { toast(t('showIf.site_saved')); setTarget(null); }, onError: (e: unknown) => setErr(errText(e, t)) };
  const body = Object.keys(rule).length ? rule : null;
  return (
    <section className="mt-6 space-y-4" data-testid="site-showif" aria-label={t('showIf.site_title')}>
      <div>
        <h3 className="font-semibold">{t('showIf.site_title')}</h3>
        <p className="text-sm text-mute">{t('showIf.site_note')}</p>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm" aria-label={t('showIf.site_master')}>
          <caption className="p-2 text-start font-semibold">{t('showIf.site_master')}</caption>
          <tbody>
            {editable.map((c) => {
              const r = rules?.master?.[String(c.ord)];
              return (
                <tr key={c.ord} className="border-t border-line" data-testid={`siteShowIf-master-${c.letter}`}>
                  <td className="p-2 font-mono">{c.letter}</td>
                  <td className="p-2">{c.header}</td>
                  <td className="p-2"><span className={r ? '' : 'text-mute'}>{showIfSummary(r, (code) => masterCols.find((x) => x.code === code)?.label_en ?? code) || '—'}</span></td>
                  <td className="p-2 text-end">
                    <button type="button" className="btn btn-ghost p-1" data-testid={`siteShowIf-master-edit-${c.letter}`} aria-label={t('showIf.edit', { code: `${c.letter} ${c.header}` })} title={t('showIf.edit', { code: `${c.letter} ${c.header}` })}
                      onClick={() => open({ kind: 'master', ord: c.ord, code: String(c.ord), label: `${c.letter} ${c.header}` }, r)}><EyeOff size={14} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm" aria-label={t('showIf.site_custom')}>
          <caption className="p-2 text-start font-semibold">{t('showIf.site_custom')}</caption>
          <tbody>
            {custom.map((f) => {
              const r = rules?.custom?.[f.code];
              const required = (f as { required?: boolean }).required === true;
              return (
                <tr key={f.id} className="border-t border-line" data-testid={`siteShowIf-custom-${f.code}`}>
                  <td className="p-2 font-mono">{f.code}</td>
                  <td className="p-2">{label(f)}</td>
                  <td className="p-2"><span className={r ? '' : 'text-mute'}>{showIfSummary(r, (code) => customCols.find((x) => x.code === code)?.label_en ?? code) || '—'}</span></td>
                  <td className="p-2 text-end">
                    {required ? <span className="text-mute" title={t('showIf.required_always')}>{t('showIf.required_short')}</span> : (
                      <button type="button" className="btn btn-ghost p-1" data-testid={`siteShowIf-custom-edit-${f.code}`} aria-label={t('showIf.edit', { code: f.code })} title={t('showIf.edit', { code: f.code })}
                        onClick={() => open({ kind: 'custom', id: f.id, code: f.code, label: label(f), version: f.version }, r)}><EyeOff size={14} /></button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <FormDialog inline open={target !== null} onClose={() => setTarget(null)} testid="siteShowIf-dialog" title={target ? t('showIf.title', { code: target.label }) : ''} error={err} busy={setMaster.isPending || setCustom.isPending}
        onSubmit={(reason) => {
          if (!target) return;
          setErr(null);
          if (target.kind === 'master') setMaster.mutate({ ord: target.ord, rule: body, reason }, done);
          else setCustom.mutate({ id: target.id, version: target.version, rule: body, reason }, done);
        }}>
        {target && (
          <div className="space-y-2">
            <ShowIfEditor noStates rule={rule} onChange={setRule} columns={target.kind === 'master' ? masterCols : customCols} roles={roles} self={target.code} />
            <button type="button" className="btn btn-ghost text-sm" data-testid="siteShowIf-clear" onClick={() => setRule({})}>{t('showIf.clear')}</button>
          </div>
        )}
      </FormDialog>
    </section>
  );
}
