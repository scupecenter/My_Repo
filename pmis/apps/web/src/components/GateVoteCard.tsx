import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCastVote, useEvaluateQuorum } from '@/api/pmoTail';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

interface Branch {
  policy_id: string; name_en: string; name_ar: string;
  quorum_n: number; quorum_m: number; reject_n: number;
  approvals: number; rejects: number; abstains: number; state: string;
}

/**
 * DOM-17 vote card: the quorum state of one subject (a stage gate of one
 * project/site, or one workflow task in Approvals) with approve / reject /
 * abstain buttons. The subject id always comes from the caller (decision
 * rights or the approval row), never typed by hand. Go stays refused by
 * the decision door until the branch state is approved.
 */
export function GateVoteCard({ area, subjectType, subjectId, policyId, round = 1, testId = 'gate-vote-card' }: {
  area: string; subjectType: string; subjectId: string;
  policyId?: string | null; round?: number; testId?: string;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const evaluate = useEvaluateQuorum();
  const vote = useCastVote();
  const [note, setNote] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [state, setState] = useState('');

  const refresh = () => {
    if (!subjectId) return;
    evaluate.mutate(
      { area, subject_type: subjectType, subject_id: subjectId, round },
      { onSuccess: (d) => {
          const r = d as unknown as { state?: string; branches?: Branch[] };
          setState(r.state ?? '');
          setBranches((r.branches ?? []).filter((b) => !policyId || b.policy_id === policyId));
        } });
  };
  useEffect(refresh, [area, subjectType, subjectId, policyId, round]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!subjectId || branches.length === 0) return null;
  const cast = (branch: Branch, decision: 'approve' | 'reject' | 'abstain') =>
    vote.mutate(
      { policy_id: branch.policy_id, subject_type: subjectType, subject_id: subjectId, decision, round, note: note.trim() },
      { onSuccess: () => { toast(t('stageGates.vote_saved')); setNote(''); refresh(); } });

  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid={testId}>
      <h3 className="text-sm font-semibold">{t('stageGates.vote_title')}</h3>
      {branches.map((b) => (
        <div key={b.policy_id} className="space-y-1 text-sm" data-testid={`gate-vote-branch-${b.policy_id}`}>
          <p>
            <span className="font-semibold">{(ar && b.name_ar) || b.name_en}</span>{' '}
            <span data-testid="gate-vote-counts">
              {t('stageGates.vote_counts', { approvals: b.approvals, n: b.quorum_n, m: b.quorum_m, rejects: b.rejects, rejectN: b.reject_n })}
            </span>{' '}
            <span className="chip" data-testid="gate-vote-state">{t(`stageGates.vote_state_${b.state}`)}</span>
          </p>
          {b.state === 'pending' && (
            <p className="text-mute" data-testid="gate-vote-remaining">
              {t('stageGates.vote_remaining', { count: Math.max(0, b.quorum_n - b.approvals) })}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="block grow text-sm">{t('stageGates.vote_note')}
              <input className="input mt-1 block w-full" data-testid="gate-vote-note" value={note}
                onChange={(e) => setNote(e.target.value)} /></label>
            {(['approve', 'reject', 'abstain'] as const).map((d) => (
              <button key={d} type="button" className="btn" data-testid={`gate-vote-${d}`}
                disabled={note.trim().length < 3 || vote.isPending}
                onClick={() => cast(b, d)}>{t(`stageGates.vote_${d}`)}</button>
            ))}
          </div>
        </div>
      ))}
      {state && <p className="text-xs text-mute" data-testid="gate-vote-overall">{t(`stageGates.vote_state_${state}`)}</p>}
      {vote.isError && <p role="alert" className="text-sm text-lateInk">{errText(vote.error, t)}</p>}
      {evaluate.isError && <p role="alert" className="text-sm text-lateInk">{errText(evaluate.error, t)}</p>}
    </div>
  );
}

