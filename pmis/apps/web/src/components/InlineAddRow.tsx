import { Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** LI-7: the add row at the foot of a table. Cells are the fields of the create form; the last cell holds the mandatory reason (min 3 characters, as the contract says) and the Add button.
 *  It is a table row marked `data-row-add`, so key C focuses its first input. It only draws what the screen's New dialog already asks for and sends through the same create call. */
export function InlineAddRow({ testid, colSpan, cells, valid, busy, error, onAdd, onDone }: {
  testid: string;
  colSpan: number;
  /** One cell per field; render the inputs, the first one gets `data-row-add-first`. */
  cells: ReactNode[];
  valid: boolean;
  busy?: boolean;
  error?: string | null;
  /** Called with the trimmed reason. Return nothing; call `onDone` to clear after success. */
  onAdd: (reason: string, reset: () => void) => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const short = reason.trim().length < 3;
  const reset = () => { setReason(''); setTouched(false); onDone?.(); };
  const submit = () => { if (short || !valid || busy) { setTouched(true); return; } onAdd(reason.trim(), reset); };
  const key = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
  return (
    <>
      <tr className="border-t border-line bg-card2" data-row-add="" data-testid={testid} onKeyDown={key}>
        {cells.map((c, i) => <td key={i} className="p-2">{c}</td>)}
        <td className="p-2 text-end" colSpan={Math.max(1, colSpan - cells.length)}>
          <span className="inline-flex items-center gap-1">
            <input className="input w-48 font-normal" data-testid={`${testid}-reason`} placeholder={t('common.reason')} aria-label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && short} />
            <button type="button" className="btn btn-accent" data-testid={`${testid}-add`} disabled={busy} onClick={submit}><Plus size={14} />{t('common.add')}</button>
          </span>
        </td>
      </tr>
      {(error || (touched && short)) && <tr><td colSpan={colSpan} className="px-2 pb-2"><p role="alert" data-testid={`${testid}-error`} className="text-sm text-lateInk">{error ?? t('common.reason_required')}</p></td></tr>}
    </>
  );
}
