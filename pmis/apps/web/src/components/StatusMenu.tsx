import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { expected, useRecordOp } from '@/api/registers';
import { useStatusMenuSettings } from '@/api/statusMenu';
import type { RegisterRecord } from '@/api/types';
import { errText } from './FormDialog';
import { RejectDialog } from './RejectDialog';
import { StatusChip } from './TableKit';
import { useToast } from './Toast';

type Op = 'submit' | 'review' | 'approve' | 'reject';
const OPS: Op[] = ['submit', 'review', 'approve', 'reject'];

/**
 * LI-3: the status chip of a register row. With Settings > Screens > Interface > Status menu on, a click opens only the transitions the record may take now
 * (the server's `allowed_actions`), each through the existing record operation (If-Match, the Matrix, the approval chain and the step-up are unchanged). A return
 * asks for its note in the existing dialog. With the setting off, or nothing allowed, it is the plain chip. Void stays in the drawer and the bulk bar.
 */
export function StatusMenu({ rec, registerKey, tone, label, testid }: { rec: RegisterRecord; registerKey: string; tone: string; label: string; testid: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { enabled } = useStatusMenuSettings();
  const op = useRecordOp(registerKey);
  const [open, setOpen] = useState(false);
  const [rej, setRej] = useState(false);
  const acts = OPS.filter((a) => rec.allowed_actions?.includes(a));
  const chip = <StatusChip tone={tone} testid={testid} text={label}>{label}</StatusChip>;
  if (!enabled || acts.length === 0) return chip;
  const run = (o: Op, note?: string) => {
    setOpen(false);
    op.mutate({ record: rec, op: o, ...(note ? { note } : {}) }, { onSuccess: () => toast(t('approvals.done')), onError: (e) => toast(errText(e, t), 'err') });
  };
  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button type="button" className="rounded-full focus-visible:outline focus-visible:outline-2" data-testid={`${testid}-menu`} aria-haspopup="menu" aria-expanded={open}
            aria-label={t('statusMenu.change', { state: label })} onClick={(e) => e.stopPropagation()}>
            {chip}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={4} data-testid={`${testid}-list`} onClick={(e) => e.stopPropagation()} className="card z-[60] min-w-44 p-1">
            <ul role="menu" aria-label={t('statusMenu.title')}>
              {acts.map((a) => (
                <li key={a} role="none">
                  <button type="button" role="menuitem" data-testid={`${testid}-${a}`} className="w-full rounded px-3 py-2 text-start text-sm hover:bg-sunk focus-visible:bg-sunk"
                    onClick={() => { if (a === 'reject') { setOpen(false); setRej(true); } else run(a); }}>
                    {t(`statusMenu.op_${a}`, { state: t(`regState.${expected(rec, a)}`) })}
                  </button>
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <RejectDialog open={rej} title={t('statusMenu.reject_title', { state: t(`regState.${expected(rec, 'reject')}`) })} onClose={() => setRej(false)} onSend={(note) => { setRej(false); run('reject', note); }} />
    </>
  );
}
