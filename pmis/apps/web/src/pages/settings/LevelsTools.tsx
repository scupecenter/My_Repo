import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLevelResolve, useLevelResolverSetting, useSetLevelResolver, type LevelKind, type LevelName } from '@/api/levels';
import { useMatrix, usePublishMatrix } from '@/api/sites';
import type { Matrix, MatrixPatch } from '@/api/types';

/**
 * Approval levels, the tools under the read-only table (FR-7 phases 4 to 6; migrations 3913 and 3914).
 * 1. The switch `levels.use_resolver` (default off; same answers on and off). 2. Edit the rule of a row's approve level: it calls the existing Matrix save (PATCH /matrix:
 * same checks, reason, step-up, audit; no new rule store). 3. "Who can act" for one record, task or snag, with the existing doors for claim and cover (the record page, the delegation screen).
 */
const reasonOk = (s: string) => s.trim().length >= 3;

function Switch() {
  const { t } = useTranslation();
  const q = useLevelResolverSetting(), set = useSetLevelResolver();
  const [reason, setReason] = useState('');
  if (!q.data) return null;
  const on = q.data.enabled;
  return (
    <div className="space-y-2" data-testid="levels-resolver-switch">
      <h3 className="font-semibold">{t('levelsOv.switch_title')}</h3>
      <p className="text-sm text-mute">{t('levelsOv.switch_note')}</p>
      <p className="text-sm">{t('levelsOv.switch_state')}: <b data-testid="levels-resolver-state">{on ? t('levelsOv.on') : t('levelsOv.off')}</b></p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" aria-label={t('levelsOv.reason')} placeholder={t('levelsOv.reason')} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="levels-resolver-reason" />
        <button type="button" className="btn" disabled={!reasonOk(reason) || set.isPending} data-testid="levels-resolver-toggle"
          onClick={() => set.mutate({ enabled: !on, reason: reason.trim(), version: q.data!.version }, { onSuccess: () => setReason('') })}>
          {on ? t('levelsOv.turn_off') : t('levelsOv.turn_on')}
        </button>
      </div>
      {set.error && <p role="alert" className="text-sm text-danger">{set.error.message}</p>}
    </div>
  );
}

type Draftable = Matrix['stages'][number];

function RuleEditor() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const q = useMatrix(), publish = usePublishMatrix();
  const [code, setCode] = useState('');
  const [rule, setRule] = useState<'any_one' | 'all_members'>('any_one');
  const [reason, setReason] = useState('');
  const m = q.data;
  if (!m) return null;
  const row: Draftable | undefined = m.stages.find((s) => s.code === code);
  const cell = row?.cells.find((c) => c.level === 3 && !c.task_code && !c.region_id);
  const choose = (c: string) => {
    setCode(c);
    const r = m.stages.find((s) => s.code === c)?.cells.find((x) => x.level === 3 && !x.task_code && !x.region_id);
    if (r) setRule(r.rule);
  };
  const save = () => {
    if (!row || !cell) return;
    const patch: MatrixPatch = {
      workflow_version: m.workflow_version,
      cells: [{ stage_code: row.code, task_code: null, level: 3, region_id: null, rule, assignees: cell.assignees.map((a) => ({ kind: a.kind, ref_id: a.ref_id })) }],
      reason: reason.trim(),
    };
    const draft: Matrix = { ...m, stages: m.stages.map((s) => (s.code !== row.code ? s : { ...s, cells: s.cells.map((c) => (c === cell ? { ...c, rule } : c)) })) };
    publish.mutate({ matrix: m, patch, draft }, { onSuccess: () => setReason('') });
  };
  return (
    <div className="space-y-2" data-testid="levels-rule-editor">
      <h3 className="font-semibold">{t('levelsOv.rule_title')}</h3>
      <p className="text-sm text-mute">{t('levelsOv.rule_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input" aria-label={t('levelsOv.kind')} value={code} onChange={(e) => choose(e.target.value)} data-testid="levels-rule-row">
          <option value="">{t('levelsOv.pick_row')}</option>
          {m.stages.map((s) => <option key={s.code} value={s.code}>{(ar && s.name_ar) || s.name_en}</option>)}
        </select>
        <select className="input" aria-label={t('levelsOv.approve')} value={rule} disabled={!cell} onChange={(e) => setRule(e.target.value as 'any_one' | 'all_members')} data-testid="levels-rule-value">
          <option value="any_one">{t('levelsOv.any_one')}</option>
          <option value="all_members">{t('levelsOv.all_members')}</option>
        </select>
        <input className="input" aria-label={t('levelsOv.reason')} placeholder={t('levelsOv.reason')} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="levels-rule-reason" />
        <button type="button" className="btn" disabled={!cell || cell.rule === rule || !reasonOk(reason) || publish.isPending} onClick={save} data-testid="levels-rule-save">{t('levelsOv.save_rule')}</button>
      </div>
      {publish.error && <p role="alert" className="text-sm text-danger">{publish.error.message}</p>}
    </div>
  );
}

function WhoCanAct() {
  const { t } = useTranslation();
  const [kind, setKind] = useState<LevelKind>('register');
  const [level, setLevel] = useState<LevelName>('approve');
  const [ref, setRef] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref.trim());
  const r = useLevelResolve(kind, ref.trim(), level, valid && asked === `${kind}|${ref.trim()}|${level}`);
  return (
    <div className="space-y-2" data-testid="levels-who">
      <h3 className="font-semibold">{t('levelsOv.who_title')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input" aria-label={t('levelsOv.kind')} value={kind} onChange={(e) => setKind(e.target.value as LevelKind)} data-testid="levels-who-kind">
          <option value="task">{t('levelsOv.k_task')}</option><option value="register">{t('levelsOv.k_register')}</option><option value="snag">{t('levelsOv.k_snag')}</option>
        </select>
        <select className="input" aria-label={t('levelsOv.level')} value={level} onChange={(e) => setLevel(e.target.value as LevelName)} data-testid="levels-who-level">
          <option value="entry">{t('levelsOv.entry')}</option><option value="review">{t('levelsOv.review')}</option><option value="approve">{t('levelsOv.approve')}</option>
        </select>
        <input className="input" aria-label={t('levelsOv.ref')} placeholder={t('levelsOv.ref')} value={ref} onChange={(e) => setRef(e.target.value)} data-testid="levels-who-ref" />
        <button type="button" className="btn" disabled={!valid} onClick={() => setAsked(`${kind}|${ref.trim()}|${level}`)} data-testid="levels-who-go">{t('levelsOv.who_go')}</button>
      </div>
      {r.error && <p role="alert" className="text-sm text-danger">{r.error.message}</p>}
      {r.data && (
        <div className="text-sm" data-testid="levels-who-result">
          <p>{t('levelsOv.rule')}: <b data-testid="levels-who-rule">{r.data.rule === 'all_members' ? t('levelsOv.all_members') : t('levelsOv.any_one')}</b> · {t('levelsOv.people', { n: r.data.people.length })}</p>
          <ul className="list-disc ps-5">{r.data.people.map((p) => <li key={`${p.user_id}|${p.via_group ?? ''}`} className="font-mono text-xs">{p.user_id}</li>)}</ul>
        </div>
      )}
      <p className="text-sm text-mute">
        {t('levelsOv.claim_note')}{' '}
        <Link className="underline" to="/admin/delegation" data-testid="levels-delegation-link">{t('levelsOv.delegation_link')}</Link>
      </p>
    </div>
  );
}

export function LevelsTools() {
  return (
    <div className="space-y-6 border-t border-line pt-4" data-testid="levels-tools">
      <Switch />
      <RuleEditor />
      <WhoCanAct />
    </div>
  );
}
