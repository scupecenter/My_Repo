import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Gauge, RefreshCw } from 'lucide-react';
import { useRegisterBackendDoor, useSettingsCoverage, type BackendDoorInput } from '@/api/settingsCoverage';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { useToast } from '@/components/Toast';

const EMPTY: BackendDoorInput = { door: '', kind: 'sql', ui_route: '', label_en: '', label_ar: '', reason: '' };

/**
 * Settings > Data > Coverage (Report2 F5/F6/F7): every feature switch with its
 * on/off badge, every settings key with its page (SQL-only keys named, not
 * hidden), and every backend door with its UI route or a no-UI badge. An admin
 * can register or update a backend door here with a reason; the SQL doors
 * (#3420) check the rights and write the audit row.
 */
export function SettingsCoverage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const q = useSettingsCoverage();
  const register = useRegisterBackendDoor();
  const [search, setSearch] = useState('');
  const [onlySql, setOnlySql] = useState(false);
  const [onlyNoUi, setOnlyNoUi] = useState(false);
  const [form, setForm] = useState<BackendDoorInput>(EMPTY);
  // a half-typed backend door is an unsaved draft: leaving with it asks first (Decision 11)
  useUnsavedGuard({ scope: 'inline', dirty: (Object.keys(EMPTY) as (keyof BackendDoorInput)[]).some((k) => form[k] !== EMPTY[k]), label: t('coverage.register') });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="coverage-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="coverage-loading" />;
  const d = q.data;
  const needle = search.trim().toLowerCase();
  const match = (...parts: (string | null | undefined)[]) => !needle || parts.some((p) => (p ?? '').toLowerCase().includes(needle));
  const switches = d.switches.items.filter((s) => match(s.key, s.description));
  const settings = d.settings.items.filter((s) => (!onlySql || s.sql_only) && match(s.key, s.description, s.page_route));
  const doors = d.backend.items.filter((b) => (!onlyNoUi || !b.ui_route) && match(b.door, b.label_en, b.label_ar, b.ui_route));
  const onCount = d.switches.items.filter((s) => s.on).length;
  const formBad = !form.door.trim() || !form.label_en.trim() || !form.label_ar.trim() || form.reason.trim().length < 3;
  const set = (patch: Partial<BackendDoorInput>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <section className="card space-y-5 p-4" data-testid="page-settings-coverage">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-bold"><Gauge size={16} aria-hidden />{t('coverage.title')}</h2>
          <p className="text-sm text-mute">{t('coverage.note')}</p>
        </div>
        <Tip text={t('coverage.refresh')}>
          <button type="button" className="btn gap-1" data-testid="coverage-refresh" aria-label={t('coverage.refresh')} onClick={() => void q.refetch()}><RefreshCw size={15} aria-hidden />{t('coverage.refresh')}</button>
        </Tip>
      </div>

      <ul className="grid gap-2 sm:grid-cols-3" data-testid="coverage-summary">
        <li className="rounded-md border border-line p-2 text-sm" data-testid="coverage-summary-switches">{t('coverage.sum_switches', { on: onCount, total: d.switches.items.length })}</li>
        <li className="rounded-md border border-line p-2 text-sm" data-testid="coverage-summary-settings">{t('coverage.sum_settings', { sql: d.settings.sql_only, total: d.settings.total })}</li>
        <li className="rounded-md border border-line p-2 text-sm" data-testid="coverage-summary-backend">{t('coverage.sum_backend', { noui: d.backend.without_ui, total: d.backend.total })}</li>
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm"><span className="sr-only">{t('coverage.search')}</span>
          <input className="input w-64" data-testid="coverage-search" placeholder={t('coverage.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="coverage-only-sql" checked={onlySql} onChange={(e) => setOnlySql(e.target.checked)} />{t('coverage.only_sql')}</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="coverage-only-noui" checked={onlyNoUi} onChange={(e) => setOnlyNoUi(e.target.checked)} />{t('coverage.only_noui')}</label>
      </div>

      <div>
        <h3 className="mb-1 font-semibold">{t('coverage.switches')}</h3>
        {switches.length === 0 ? <p className="text-sm text-mute" data-testid="coverage-switches-empty">{t('coverage.empty')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="coverage-switches">
            <thead><tr className="text-start text-xs text-mute"><th className="p-1 text-start">{t('coverage.key')}</th><th className="p-1 text-start">{t('coverage.description')}</th><th className="p-1 text-start">{t('coverage.status')}</th><th className="p-1 text-start">{t('coverage.default')}</th></tr></thead>
            <tbody>{switches.map((s) => (
              <tr key={s.key} className="border-t border-line" data-testid={`coverage-switch-${s.key}`}>
                <td className="p-1 font-mono text-xs" dir="ltr">{s.key}</td>
                <td className="p-1">{s.description ?? ''}</td>
                <td className="p-1"><span className={`chip ${s.on ? 'bg-okSoft text-okText' : 'bg-card2 text-mute'}`}>{ar ? s.badge_ar : s.badge_en}</span></td>
                <td className="p-1">{t('coverage.default_off')}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </div>

      <div>
        <h3 className="mb-1 font-semibold">{t('coverage.settings')}</h3>
        {settings.length === 0 ? <p className="text-sm text-mute" data-testid="coverage-settings-empty">{t('coverage.empty')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="coverage-settings">
            <thead><tr className="text-start text-xs text-mute"><th className="p-1 text-start">{t('coverage.key')}</th><th className="p-1 text-start">{t('coverage.description')}</th><th className="p-1 text-start">{t('coverage.page')}</th></tr></thead>
            <tbody>{settings.map((s) => (
              <tr key={s.key} className="border-t border-line" data-testid={`coverage-setting-${s.key}`}>
                <td className="p-1 font-mono text-xs" dir="ltr">{s.key}</td>
                <td className="p-1">{s.description ?? ''}</td>
                <td className="p-1">{s.sql_only || !s.page_route
                  ? <span className="chip bg-warnSoft text-warnText">{t('coverage.sql_only')}</span>
                  : <Link className="underline" to={s.page_route} dir="ltr">{s.page_route}</Link>}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </div>

      <div>
        <h3 className="mb-1 font-semibold">{t('coverage.backend')}</h3>
        {doors.length === 0 ? <p className="text-sm text-mute" data-testid="coverage-backend-empty">{t('coverage.empty')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="coverage-backend">
            <thead><tr className="text-start text-xs text-mute"><th className="p-1 text-start">{t('coverage.door')}</th><th className="p-1 text-start">{t('coverage.kind')}</th><th className="p-1 text-start">{t('coverage.label')}</th><th className="p-1 text-start">{t('coverage.ui')}</th></tr></thead>
            <tbody>{doors.map((b) => (
              <tr key={b.door} className="border-t border-line" data-testid={`coverage-door-${b.door}`}>
                <td className="p-1 font-mono text-xs" dir="ltr">{b.door}</td>
                <td className="p-1">{t(`coverage.kind_${b.kind}`)}</td>
                <td className="p-1">{ar ? b.label_ar : b.label_en}</td>
                <td className="p-1">{b.ui_route
                  ? <Link className="underline" to={b.ui_route} dir="ltr">{b.ui_route}</Link>
                  : <span className="chip bg-warnSoft text-warnText">{t('coverage.no_ui')}</span>}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </div>

      <form className="space-y-3 rounded-md bg-card2 p-3" data-testid="coverage-register"
        onSubmit={(e) => { e.preventDefault(); if (!formBad) register.mutate(form, { onSuccess: () => { toast(t('coverage.saved')); setForm(EMPTY); } }); }}>
        <h3 className="font-semibold">{t('coverage.register')}</h3>
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm"><span className="font-semibold">{t('coverage.door')}</span>
            <input className="input mt-1 w-56" dir="ltr" data-testid="coverage-form-door" value={form.door} onChange={(e) => set({ door: e.target.value })} /></label>
          <label className="block text-sm"><span className="font-semibold">{t('coverage.kind')}</span>
            <select className="input mt-1 w-32" data-testid="coverage-form-kind" value={form.kind} onChange={(e) => set({ kind: e.target.value as BackendDoorInput['kind'] })}>
              <option value="api">{t('coverage.kind_api')}</option><option value="sql">{t('coverage.kind_sql')}</option><option value="job">{t('coverage.kind_job')}</option>
            </select></label>
          <label className="block text-sm"><span className="font-semibold">{t('coverage.ui_route')}</span>
            <input className="input mt-1 w-64" dir="ltr" placeholder="/admin/settings/data/coverage" data-testid="coverage-form-ui" value={form.ui_route} onChange={(e) => set({ ui_route: e.target.value })} /></label>
          <label className="block text-sm"><span className="font-semibold">{t('coverage.label_en')}</span>
            <input className="input mt-1 w-56" data-testid="coverage-form-label-en" value={form.label_en} onChange={(e) => set({ label_en: e.target.value })} /></label>
          <label className="block text-sm"><span className="font-semibold">{t('coverage.label_ar')}</span>
            <input className="input mt-1 w-56" data-testid="coverage-form-label-ar" value={form.label_ar} onChange={(e) => set({ label_ar: e.target.value })} /></label>
          <label className="block text-sm"><span className="font-semibold">{t('coverage.reason')}</span>
            <input className="input mt-1 w-64" data-testid="coverage-form-reason" value={form.reason} onChange={(e) => set({ reason: e.target.value })} /></label>
        </div>
        {register.isError && <p role="alert" className="text-xs text-lateInk" data-testid="coverage-register-error">{errText(register.error, t)}</p>}
        <button type="submit" className="btn btn-accent" data-testid="coverage-register-save" disabled={formBad || register.isPending}>{t('coverage.save')}</button>
      </form>
    </section>
  );
}
