import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { useHighRiskActions } from '@/api/highRiskActions';
import { isHighRiskAction, resolveHighRiskAction } from '@/lib/highRiskActions';

/**
 * C2-8: the countdown confirm. A call site names only the action (`settings.data_reset`); the level, the
 * countdown seconds and whether a reason is required all come from the central registry
 * (GET /settings/high-risk-actions), never from a `highRisk` flag at the call site. An action with no registry
 * row runs at once, with the plain confirm. While the countdown runs the confirm button stays disabled and
 * shows the seconds left; the step-up itself, where the registry asks for one, stays the action's own.
 */
export function useCountdownConfirm(): {
  guard: (actionKey: string, run: (reason?: string) => void, what: string) => void;
  dialog: ReactNode;
} {
  const { t, i18n } = useTranslation();
  const registry = useHighRiskActions();
  const [ask, setAsk] = useState<{ actionKey: string; run: (reason?: string) => void; what: string } | null>(null);
  const [left, setLeft] = useState(0);
  const row = ask ? resolveHighRiskAction(registry.data, ask.actionKey) : undefined;
  const seconds = row?.countdown_seconds ?? 0;

  useEffect(() => {
    if (!ask) return;
    setLeft(seconds);
    if (seconds <= 0) return;
    const id = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [ask, seconds]);

  const guard = (actionKey: string, run: (reason?: string) => void, what: string) => {
    if (!isHighRiskAction(registry.data, actionKey)) { run(); return; }
    setAsk({ actionKey, run, what });
  };
  const dialog = ask && row ? (
    <FormDialog
      open
      onClose={() => setAsk(null)}
      title={i18n.language.startsWith('ar') ? row.title_ar : row.title_en}
      testid="countdown-confirm"
      withReason={row.reason_required}
      submitLabel={left > 0 ? t('highrisk.wait', { seconds: left }) : t('highrisk.go')}
      disabled={left > 0}
      onSubmit={(reason?: string) => { const a = ask; setAsk(null); a?.run(reason); }}
    >
      <p data-testid="countdown-confirm-text">
        {t('highrisk.text', { what: ask.what, seconds: row.countdown_seconds, level: t(`highrisk.level_${row.risk_level}`) })}
      </p>
    </FormDialog>
  ) : null;
  return { guard, dialog };
}
