import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';

export function EmployeeId() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[0-9]{4}$/.test(v)) return setErr(t('employeeId.invalid'));
    try {
      await api.post('/auth/employee-id', { body: { employee_id: v } });
      await qc.invalidateQueries({ queryKey: ['session'] });
    } catch (x) {
      const code = x instanceof ApiError ? (x.problem.errors?.[0]?.code ?? x.code) : '';
      // contract 0.15.60: the real API answers 409 invalid_transition until the M365 sign-in and the staff registry exist (Q625)
      setErr(code === 'not_in_registry' ? t('employeeId.not_in_registry') : code === 'duplicate' ? t('employeeId.duplicate')
        : code === 'invalid_transition' ? t('employeeId.unavailable') : code === 'rate_limited' ? t('employeeId.rate_limited') : t('errors.generic'));
    }
  };
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <DraftRegion id="employee-id" scope="pages" className="w-[min(420px,100%)]">
      <form onSubmit={(e) => void submit(e)} className="card space-y-3 p-6" data-testid="employee-id-form">
        <h1 className="text-xl font-bold">{t('employeeId.title')}</h1>
        <p className="text-mute">{t('employeeId.body')}</p>
        <label htmlFor="eid" className="block text-sm font-semibold">{t('employeeId.label')}</label>
        <input id="eid" data-testid="employee-id-input" className="input mono" dir="ltr" inputMode="numeric" maxLength={4} value={v} onChange={(e) => { setV(e.target.value); setErr(''); }} aria-invalid={!!err} aria-describedby={err ? 'employee-id-error' : undefined} />
        {err && <p role="alert" id="employee-id-error" data-testid="employee-id-error" className="text-lateInk">{err}</p>}
        <button type="submit" className="btn btn-accent w-full" data-testid="employee-id-submit">{t('employeeId.submit')}</button>
        <input id="eid" data-testid="employee-id-input" className="input mono" dir="ltr" inputMode="numeric" maxLength={4} value={v} onChange={(e) => { setV(e.target.value); setErr(''); }} />
        {err && <p role="alert" data-testid="employee-id-error" className="text-lateInk">{err}</p>}
      </form>
      </DraftRegion>
    </div>
  );
}
