import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { usePublicForm, useSubmitPublicForm, type PublicFormField } from '@/api/publicForms';

const Shell = ({ children, testid }: { children: React.ReactNode; testid: string }) => (
  <div className="grid min-h-screen place-items-center p-4"><div className="card w-[min(560px,100%)] space-y-4 p-6" data-testid={testid}>{children}</div></div>
);

const optionOf = (o: NonNullable<PublicFormField['options']>[number], ar: boolean): [string, string] => {
  if (typeof o === 'string') return [o, o];
  const v = o.value ?? o.code ?? '';
  return [v, (ar && o.label_ar) || o.label_en || v];
};

/**
 * I-5 (migration 4243): the public page of an intake form, /forms/:token. No session. It shows the fields the administrator chose and sends them; nothing is
 * written to a register: the submission waits for review. One answer for every link that does not work (the page never says why). A hidden field catches bots.
 */
export function PublicForm() {
  useEffect(() => { // the address holds the token: no indexing, no Referer
    const add = (name: string, content: string) => { const m = document.createElement('meta'); m.name = name; m.content = content; document.head.appendChild(m); return m; };
    const els = [add('robots', 'noindex, nofollow'), add('referrer', 'no-referrer')];
    return () => els.forEach((e) => e.remove());
  }, []);
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const { token = '' } = useParams();
  const q = usePublicForm(token);
  const submit = useSubmitPublicForm(token);
  const [vals, setVals] = useState<Record<string, string | boolean>>({});
  const [trap, setTrap] = useState('');
  const [missing, setMissing] = useState<string[]>([]);

  if (q.isLoading) return <Shell testid="pubform-loading"><p className="text-mute">{t('common.loading')}</p></Shell>;
  if (q.isError || !q.data) {
    const limited = q.error instanceof ApiError && q.error.status === 429;
    return <Shell testid="pubform-invalid"><h1 className="text-xl font-bold">{t('publicForms.invalid_title')}</h1><p className="text-mute">{limited ? t('login.rate') : t('publicForms.invalid_text')}</p></Shell>;
  }
  if (submit.isSuccess) {
    return <Shell testid="pubform-done"><h1 className="text-xl font-bold">{t('publicForms.done_title')}</h1><p>{t('publicForms.done_text')}</p></Shell>;
  }
  const def = q.data;
  const set = (code: string, v: string | boolean) => setVals((p) => ({ ...p, [code]: v }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submit.isPending) return;
    const need = def.fields.filter((f) => f.required && f.field_type !== 'yes_no' && String(vals[f.code] ?? '').trim() === '').map((f) => f.code);
    setMissing(need);
    if (need.length) return;
    const data: Record<string, string | number | boolean> = {};
    for (const f of def.fields) {
      const v = vals[f.code];
      if (f.field_type === 'yes_no') { if (v !== undefined || f.required) data[f.code] = v === true; continue; }
      if (v === undefined || String(v).trim() === '') continue;
      data[f.code] = f.field_type === 'number' ? Number(v) : String(v).trim();
    }
    submit.mutate({ data, website: trap });
  };
  const limited = submit.error instanceof ApiError && submit.error.status === 429;
  const refused = submit.error instanceof ApiError && submit.error.status === 422;
  return (
    <form onSubmit={onSubmit} noValidate className="grid min-h-screen place-items-center p-4" data-testid="pubform-form">
      <div className="card w-[min(560px,100%)] space-y-4 p-6">
        <h1 className="text-xl font-bold">{def.name}</h1>
        <p className="text-mute">{t('publicForms.intro')}</p>
        {def.fields.map((f) => {
          const id = `pubform-${f.code}`, label = (ar && f.label_ar) || f.label_en, bad = missing.includes(f.code);
          const opts = Array.isArray(f.options) ? f.options.map((o) => optionOf(o, ar)) : [];
          return (
            <div key={f.code}>
              <label className="block text-sm font-semibold" htmlFor={id}>{label}{f.required && <span className="text-danger" aria-hidden> *</span>}</label>
              {f.field_type === 'yes_no'
                ? <input id={id} data-testid={id} type="checkbox" className="mt-1" checked={vals[f.code] === true} onChange={(e) => set(f.code, e.target.checked)} />
                : f.field_type === 'list' && opts.length > 0
                  ? <select id={id} data-testid={id} className="input mt-1" value={String(vals[f.code] ?? '')} onChange={(e) => set(f.code, e.target.value)}>
                      <option value="" />
                      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  : <input id={id} data-testid={id} className="input mt-1" dir={f.field_type === 'text' ? 'auto' : 'ltr'} maxLength={def.max_value_chars ?? 1000}
                      type={f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : 'text'} value={String(vals[f.code] ?? '')} onChange={(e) => set(f.code, e.target.value)} />}
              {bad && <p className="mt-1 text-xs text-danger" data-testid={`${id}-required`}>{t('publicForms.required')}</p>}
            </div>
          );
        })}
        {/* the trap: hidden from people (off screen, no tab stop, no autofill); a bot that fills it is dropped by the server */}
        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
          <label htmlFor="pubform-website">Website</label>
          <input id="pubform-website" data-testid="pubform-website" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>
        {submit.isError && <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" role="alert" data-testid="pubform-error">{limited ? t('login.rate') : refused ? t('publicForms.refused') : t('publicForms.failed')}</p>}
        <button className="btn btn-accent" data-testid="pubform-send" type="submit" disabled={submit.isPending}>{t('publicForms.send')}</button>
      </div>
    </form>
  );
}
