import { GitBranch } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterFold, useSetRegisterFold } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings, Registers, Field fold (migration 4833, contract 0.15.4833, U-27 step 4): the switch behind which register fields are read from the one
 * field definition table instead of register_fields. Off by default. Turning it on runs the fold and the database refuses while a parity run is not
 * empty; turning it off only flips the switch (the folded rows stay for the next on). Every change asks for a reason and is audited. register_fields
 * itself is dropped only in a later reviewed change, never from this screen.
 */
export function RegisterFold() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRegisterFold();
  const set = useSetRegisterFold();
  const [ask, setAsk] = useState(false);
  if (q.isError && (q.error as { status?: number }).status === 403) return <section className="card p-4" data-testid="fold-readonly"><p className="text-sm text-mute">{t('registerfold.readonly')}</p></section>;
  if (!q.data) return <QueryFallback queries={[q]} testid="fold-loading" />;
  const cur = q.data;
  const next = !cur.enabled;
  const save = (reason: string) =>
    set.mutate(
      { version: cur.version, enabled: next, reason },
      { onSuccess: () => { setAsk(false); toast(t('registerfold.saved')); }, onError: () => {} },
    );
  return (
    <section className="card space-y-4 p-4" data-testid="page-register-fold">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><GitBranch size={16} aria-hidden />{t('registerfold.title')}</h2>
        <p className="text-sm text-mute">{t('registerfold.note')}</p>
      </div>

      <dl className="grid max-w-xl grid-cols-2 gap-2 text-sm">
        <dt className="text-mute">{t('registerfold.state')}</dt>
        <dd data-testid="fold-state" className={cur.enabled ? 'font-semibold' : ''}>{cur.enabled ? t('registerfold.on') : t('registerfold.off')}</dd>
        <dt className="text-mute">{t('registerfold.register_rows')}</dt>
        <dd data-testid="fold-register-rows">{cur.register_rows}</dd>
        <dt className="text-mute">{t('registerfold.folded_rows')}</dt>
        <dd data-testid="fold-folded-rows">{cur.folded_rows}</dd>
        <dt className="text-mute">{t('registerfold.parity_open')}</dt>
        <dd data-testid="fold-parity-open" className={cur.parity_open > 0 ? 'font-semibold text-warn' : ''}>{cur.parity_open}</dd>
        {cur.updated_at && (<>
          <dt className="text-mute">{t('registerfold.updated')}</dt>
          <dd data-testid="fold-updated">{fmtDateTime(cur.updated_at, i18n.language)}{cur.updated_by ? ` · ${cur.updated_by.display_name}` : ''}</dd>
        </>)}
      </dl>

      {next && cur.parity_open > 0 && <p className="text-sm text-warn" data-testid="fold-parity-warn">{t('registerfold.parity_warn')}</p>}
      <button className="btn btn-accent" data-testid="fold-toggle" disabled={!cur.can_edit || set.isPending} onClick={() => setAsk(true)}>
        {cur.enabled ? t('registerfold.turn_off') : t('registerfold.turn_on')}
      </button>
      {set.isError && <p className="text-sm text-danger" data-testid="fold-error">{errText(set.error as never, t)}</p>}

      <FormDialog
        open={ask}
        testid="register-fold-dialog"
        title={next ? t('registerfold.confirm_on') : t('registerfold.confirm_off')}
        submitLabel={next ? t('registerfold.turn_on') : t('registerfold.turn_off')}
        busy={set.isPending}
        error={set.isError ? errText(set.error as never, t) : null}
        onClose={() => setAsk(false)}
        onSubmit={save}
      >
        <p className="text-sm">{next ? t('registerfold.confirm_on_note') : t('registerfold.confirm_off_note')}</p>
      </FormDialog>
    </section>
  );
}
