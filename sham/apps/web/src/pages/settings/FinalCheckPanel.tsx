import { useTranslation } from 'react-i18next';
import { useRegisterLinkHealth } from '@/api/p4c';
import { useRegisterDefs } from '@/api/registers';
import { useRegisterLinkCatalogue } from '@/api/registerLinks';

/**
 * FINAL-CHECK (Settings > Registers > Final check, System Admin): the live part of the end-of-build link check. Read only, no data change.
 * Counts the broken links, the links whose check on save is on while records are broken, the links that can be switched on, and the registers
 * that have no link. The full report (also: text fields that look like links, the visibility guard) is `node tools/final-check.mjs`.
 */
export function FinalCheckPanel() {
  const { t } = useTranslation();
  const health = useRegisterLinkHealth();
  const cat = useRegisterLinkCatalogue();
  const defs = useRegisterDefs();
  if (health.isLoading || health.isError || !health.data) return null;
  const flag = new Map((cat.data?.links ?? []).map((l) => [`${l.from_register}-${l.field}`, l]));
  const broken = health.data.filter((l) => l.orphan_rows > 0);
  const onBroken = broken.filter((l) => flag.get(`${l.register_key}-${l.field_code}`)?.enforce);
  const ready = health.data.filter((l) => l.orphan_rows === 0 && l.with_value > 0 && flag.get(`${l.register_key}-${l.field_code}`)?.enforce === false);
  const used = new Set(health.data.flatMap((l) => [l.register_key, l.target_register]));
  const unlinked = (defs.data ?? []).filter((d) => !used.has(d.register_key));
  const rows: [string, number][] = [['orphans', broken.length], ['on_broken', onBroken.length], ['ready', ready.length], ['unlinked', unlinked.length]];
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="final-check-panel">
      <h3 className="text-sm font-semibold">{t('links.final_title')}</h3>
      <p className="text-xs text-ink-muted">{t('links.final_hint')}</p>
      <ul className="space-y-1 text-sm">
        {rows.map(([k, n]) => (
          <li key={k} data-testid={`final-check-${k}`} data-n={n}>{t(`links.final_${k}`, { n })}</li>
        ))}
      </ul>
      <p className="text-xs">{t('links.final_script')} <code dir="ltr">node tools/final-check.mjs</code></p>
    </section>
  );
}
