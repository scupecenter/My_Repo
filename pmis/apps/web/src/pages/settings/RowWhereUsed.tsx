import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ROW_WHERE_USED } from '@/lib/rowWhereUsed';

/**
 * "Where this setting is used" at row level (must-have م-10): the row-level twin of WhereUsed (SettingsSearch.tsx).
 * Mounted on the high-impact rows (notification policy, identity, operations limits, retention); a row with no entry
 * renders nothing, never a wrong text.
 */
export function RowWhereUsed({ row }: { row: string }) {
  const { t, i18n } = useTranslation();
  const w = ROW_WHERE_USED[row];
  if (!w) return null;
  return (
    <details className="mb-3 rounded-md border border-line p-2 text-sm" data-testid={`row-where-used-${row}`}>
      <summary className="cursor-pointer font-semibold" title={t('settingsUse.hint')}>{t('rowWhereUsed.title')}</summary>
      <p className="mt-1 text-mute">{i18n.language === 'ar' ? w.ar : w.en}</p>
      {w.to && <Link to={w.to} className="btn mt-1 px-2 py-1 text-xs" data-testid={`row-where-used-open-${row}`}>{t('settingsUse.open')}</Link>}
    </details>
  );
}
