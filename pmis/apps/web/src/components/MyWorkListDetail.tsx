import { ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { TaskSummary } from '@/api/types';
import { useUiFeatures } from '@/api/uiFeatures';
import { Holders } from './HolderChip';
import { ListDetail } from './ListDetail';
import { PersonTag } from './PersonTag';
import { BallSince, ExternalParty, SlaOverrun, StaleBadge } from './TaskTiming';

const SLA_CHIP: Record<string, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk', none: 'bg-lockBg text-lockInk' };

/** V-3 follow-up (tasks): the My Work buckets as one list with the chosen task open beside it. Read only: the pane shows what the
 *  cards and rows already show; the full record stays in the existing task drawer (the Open button). Same rows as the list view. */
export function MyWorkListDetail({ buckets, slaPick, onOpen }: {
  buckets: { id: 'late' | 'do_now' | 'waiting'; items: TaskSummary[] }[];
  slaPick: string | null;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ui = useUiFeatures();
  const [sp, setSp] = useSearchParams();
  const name = (x: TaskSummary) => (i18n.language === 'ar' && x.name_ar ? x.name_ar : x.name_en);
  const slaOf = (x: TaskSummary) => (x.sla?.colour && SLA_CHIP[x.sla.colour] ? x.sla.colour : 'none');
  const flat = useMemo(() => buckets.flatMap((b) => b.items.map((task) => ({ bucket: b.id, task }))), [buckets]);
  const shown = useMemo(() => (slaPick ? flat.filter((x) => slaOf(x.task) === slaPick) : flat), [flat, slaPick]);
  const items = useMemo(() => shown.map(({ bucket, task }) => ({
    id: task.id,
    title: `${task.site_code} ${task.task_code} · ${name(task)}`,
    sub: t(`myWork.${bucket}`),
    badge: task.sla?.colour ? <span className={`chip ${SLA_CHIP[slaOf(task)]}`}>{t('approvals.sla')} {task.sla.elapsed_wd ?? '–'}/{task.sla.max_wd ?? '–'}</span> : undefined,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [shown, t, i18n.language]);
  const sel = sp.get('ld') ?? '';
  const select = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ld', id); else n.delete('ld'); return n; }, { replace: true });
  const pane = (id: string) => {
    const hit = flat.find((x) => x.task.id === id);
    if (!hit) return null;
    const task = hit.task;
    const claimed = task.ball_in_court?.claimed_by;
    return (
      <div className="space-y-2" data-testid="my-work-ld-detail">
        <h2 className="text-lg font-bold"><span className="mono">{task.site_code}</span> {task.task_code} <span className="font-normal text-mute">{name(task)}</span></h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
          <span className="chip border border-line">{t(`myWork.${hit.bucket}`)}</span>
          {task.sla?.colour && <span className={`chip ${SLA_CHIP[slaOf(task)]}`}>{t('approvals.sla')} {task.sla.elapsed_wd ?? '–'}/{task.sla.max_wd ?? '–'} {t('approvals.wd')}</span>}
          <SlaOverrun task={task} />
          {claimed ? <PersonTag name={claimed.display_name} employeeId={claimed.employee_id} /> : <Holders holders={task.ball_in_court?.holders ?? []} />}
          <ExternalParty task={task} /><BallSince task={task} /><StaleBadge task={task} />
        </div>
        {task.last_return_note && <div className="text-sm text-lateInk">{t('approvals.returned_note', { note: task.last_return_note })}</div>}
        <button type="button" className="btn inline-flex items-center gap-1" data-testid="my-work-ld-open" onClick={() => onOpen(task.id)}><ExternalLink size={14} aria-hidden />{t('listDetailTasks.open_task')}</button>
      </div>
    );
  };
  return <ListDetail testid="my-work-ld" items={items} selected={sel} onSelect={select} detail={pane} width={ui.list_detail?.width ?? 'medium'} openFirst={ui.list_detail?.open_first === true}
    listLabel={t('listDetailTasks.list')} paneLabel={t('listDetailTasks.pane')} />;
}
