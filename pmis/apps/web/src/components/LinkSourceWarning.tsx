import { useTranslation } from 'react-i18next';
import { useRecordLinks } from '@/api/linkTypes';

/** LH-11 (1293): a warning, never a block, when linked records of this site are also a source of the same open task. Shown only when the server returns one;
 *  it names the task and a count, no other record. The switch is Settings > Registers > Link types. */
export function LinkSourceWarning({ entityId }: { entityId: string }) {
  const { t } = useTranslation();
  const q = useRecordLinks('register_record', entityId);
  const w = q.data?.source_warnings ?? [];
  if (q.isError || w.length === 0) return null;
  return (
    <div role="alert" className="rounded border border-line bg-waitBg p-2 text-sm text-waitInk" data-testid="reg-link-source-warning">
      {w.map((x) => <p key={x.task_code}>{t('related.source_warning', { task: x.task_code, count: x.count })}</p>)}
    </div>
  );
}
