import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLockKinds } from '@/api/entityLocks';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Data > Lock kinds (gap LNK-39, migration 4036). A read-only list of the lock catalogue: what can be locked, the right needed and how many locks
 * are open. Locking and unlocking stay on the record itself. System administrators only.
 */
export function LockKinds() {
  const { t } = useTranslation();
  const q = useLockKinds();
  if (!q.data) return <QueryFallback queries={[q]} testid="lock-kinds-loading" />;
  const yn = (b: boolean) => t(b ? 'lockKinds.yes' : 'lockKinds.no');
  return (
    <section className="card space-y-4 p-4" data-testid="page-lock-kinds">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Lock size={16} aria-hidden />{t('lockKinds.title')}</h2>
        <p className="text-sm text-mute">{t('lockKinds.note')}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="lock-kinds-table">
          <thead>
            <tr className="text-start text-mute">
              <th className="p-2 text-start">{t('lockKinds.col_kind')}</th>
              <th className="p-2 text-start">{t('lockKinds.col_right')}</th>
              <th className="p-2 text-start">{t('lockKinds.col_record')}</th>
              <th className="p-2 text-start">{t('lockKinds.col_column')}</th>
              <th className="p-2 text-start">{t('lockKinds.col_open_records')}</th>
              <th className="p-2 text-start">{t('lockKinds.col_open_columns')}</th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((k) => (
              <tr key={k.kind} data-testid={`lock-kind-${k.kind}`} className="border-t">
                <td className="p-2">{t(`lockKinds.k.${k.kind}`, { defaultValue: k.label_en })}</td>
                <td className="p-2">{k.right}</td>
                <td className="p-2">{yn(k.record)}</td>
                <td className="p-2">{yn(k.column)}</td>
                <td className="p-2" data-testid={`lock-kind-open-${k.kind}`}>{k.open_records}</td>
                <td className="p-2">{k.open_columns}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
