import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiVisualCreate, useAiVisualDecide, useAiVisualList, useAiVisualStats, type AiVisualImage } from '@/api/ai';
import type { AiVisualInspection } from '@/api/types';
import { useToast } from '@/components/Toast';

/**
 * ISDP-09 (12234): AI visual inspection as the human reviewer's assistant. The model drafts findings
 * with evidence, confidence and a diff; a person approves or rejects the draft. Nothing here accepts
 * a photo or a task, sends anything onward, or deletes anything.
 */
export function AiVisualTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useAiVisualList(true);
  const stats = useAiVisualStats(true);
  const create = useAiVisualCreate();
  const decide = useAiVisualDecide();
  const [images, setImages] = useState<AiVisualImage[]>([]);
  const [checklist, setChecklist] = useState('photo_quality | Photo is clear and complete | Required work visible');
  const [refs, setRefs] = useState({ site_id: '', task_id: '', document_file_id: '', quality_ref: '', kcp_code: '', region_id: '' });
  const [reason, setReason] = useState<Record<string, string>>({});

  const onFiles = (files: FileList | null) => {
    if (!files) return;
    const picked: AiVisualImage[] = [];
    for (const f of Array.from(files).slice(0, 4)) {
      const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(f.type)
        ? (f.type as AiVisualImage['mime']) : null;
      if (!mime) { toast(t('ai.visual.bad_type'), 'err'); continue; }
      const rd = new FileReader();
      rd.onload = () => { picked.push({ filename: f.name, mime, content_base64: String(rd.result).split(',')[1] ?? '' }); setImages([...picked]); };
      rd.readAsDataURL(f);
    }
  };

  const run = () => {
    const items = checklist.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [code, label, expected] = l.split('|').map((x) => x.trim());
      return { code: code || 'item', label: label || code || 'item', expected: expected || undefined };
    });
    create.mutate({
      site_id: refs.site_id || undefined, task_id: refs.task_id || undefined,
      document_file_id: refs.document_file_id || undefined,
      quality_ref: refs.quality_ref || undefined, kcp_code: refs.kcp_code || undefined,
      region_id: refs.region_id ? Number(refs.region_id) : undefined,
      checklist: items, images,
    }, { onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err') });
  };

  const settle = (row: AiVisualInspection, decision: 'approved' | 'rejected') =>
    decide.mutate({ id: row.id, decision, reason: reason[row.id] || undefined },
      { onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err') });

  return (
    <section className="card space-y-3 p-3" data-testid="ai-visual">
      <p className="text-sm text-mute">{t('ai.visual.note')}</p>
      {stats.data && (
        <p className="text-sm" data-testid="ai-visual-stats">
          {t('ai.visual.stats', { pending: stats.data.pending, confidence: stats.data.avg_confidence ?? '-', cost: stats.data.cost_today })}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {(['site_id', 'task_id', 'document_file_id', 'quality_ref', 'kcp_code', 'region_id'] as const).map((k) => (
          <label key={k} className="space-y-1 text-sm"><span>{t(`ai.visual.${k}`)}</span>
            <input className="input w-full" dir="ltr" data-testid={`ai-visual-${k}`} value={refs[k]}
              onChange={(e) => setRefs({ ...refs, [k]: e.target.value })} /></label>
        ))}
      </div>
      <label className="block space-y-1 text-sm"><span>{t('ai.visual.checklist')}</span>
        <textarea className="input w-full" rows={3} data-testid="ai-visual-checklist" value={checklist}
          onChange={(e) => setChecklist(e.target.value)} /></label>
      <input type="file" multiple accept="image/jpeg,image/png,image/webp" data-testid="ai-visual-files"
        onChange={(e) => onFiles(e.target.files)} />
      {images.length > 0 && <p className="text-sm" data-testid="ai-visual-picked">{images.map((i) => i.filename).join(', ')}</p>}
      <button type="button" className="btn" data-testid="ai-visual-run" disabled={!images.length || create.isPending} onClick={run}>
        {t('ai.visual.run')}
      </button>
      <ul className="space-y-3" data-testid="ai-visual-queue">
        {(list.data?.items ?? []).map((row) => (
          <li key={row.id} className="rounded border border-line p-3" data-testid={`ai-visual-row-${row.id}`}>
            <p className="text-sm font-medium">
              {t(`ai.visual.status_${row.status}`)} · {row.site_code ?? ''} {row.task_code ?? ''} {row.kcp_code ?? ''}
              {row.overall_confidence !== null && <> · {t('ai.visual.confidence', { value: row.overall_confidence })}</>}
            </p>
            {row.summary && <p className="text-sm">{row.summary}</p>}
            <ul className="text-sm">
              {row.diff.map((d) => (
                <li key={d.code}>{d.code}: {d.expected ?? '-'} → {t(`ai.visual.observed_${d.observed}`, { defaultValue: d.observed })}
                  {d.confidence !== null && <> ({d.confidence})</>} {d.evidence}</li>
              ))}
            </ul>
            <p className="text-xs text-mute">{t('ai.sources')}: {row.sources.map((s) => s.display).join(', ')}</p>
            {row.status === 'draft' && (
              <div className="flex flex-wrap items-center gap-2">
                <input className="input" data-testid={`ai-visual-reason-${row.id}`} placeholder={t('ai.visual.reason')}
                  value={reason[row.id] ?? ''} onChange={(e) => setReason({ ...reason, [row.id]: e.target.value })} />
                <button type="button" className="btn" data-testid={`ai-visual-approve-${row.id}`} disabled={decide.isPending}
                  onClick={() => settle(row, 'approved')}>{t('ai.visual.approve_draft')}</button>
                <button type="button" className="btn" data-testid={`ai-visual-reject-${row.id}`} disabled={decide.isPending}
                  onClick={() => settle(row, 'rejected')}>{t('ai.visual.reject_draft')}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
