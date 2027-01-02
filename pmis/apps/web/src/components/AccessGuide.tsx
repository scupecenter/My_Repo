import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssignments, useCatalogue, useProfiles } from '@/api/admin';
import { useRegions } from '@/api/sites';
import { explainAccess } from '@/lib/accessExplain';
import { Select } from '@/components/ui/Select';

/** N-047: "How access works" (one short diagram) and "Why can't this person see this?" (read only, from existing lists). */
export function AccessGuide() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [open, setOpen] = useState(false);
  const all = useAssignments({ role_id: '', include_ended: true });
  const cat = useCatalogue(), prof = useProfiles(true), regions = useRegions();
  const rows = useMemo(() => (all.data?.pages ?? []).flatMap((p) => p.items), [all.data]);
  const people = useMemo(() => { const m = new Map<string, string>(); rows.forEach((r) => m.set(r.user.id, r.user.display_name)); return [...m.entries()]; }, [rows]);
  const [who, setWho] = useState(''), [mod, setMod] = useState(''), [reg, setReg] = useState('');
  const nm = (x: { name_en: string; name_ar?: string | null }) => (ar && x.name_ar) || x.name_en;
  const mine = rows.filter((r) => r.user.id === who);
  const verdict = who && mod ? explainAccess(mine, mod, reg ? Number(reg) : null, prof.data ?? []) : null;
  const steps = ['role', 'profile', 'scope', 'result'] as const;
  return (
    <section className="card mb-4 p-3" data-testid="access-guide">
      <button type="button" className="flex items-center gap-1 font-semibold" data-testid="access-guide-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} className="rtl:rotate-180" />}{t('access_guide.title')}
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          <ol className="flex flex-wrap items-stretch gap-2" data-testid="access-guide-steps">
            {steps.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <div className="rounded-md border border-line bg-card2 p-2 text-sm"><b>{i + 1}. {t(`access_guide.step_${s}`)}</b><p className="text-mute">{t(`access_guide.step_${s}_note`)}</p></div>
                {i < steps.length - 1 && <span aria-hidden className="text-mute rtl:rotate-180">→</span>}
              </li>
            ))}
          </ol>
          <div data-testid="access-why">
            <p className="mb-2 font-semibold">{t('access_guide.why_title')}</p>
            <div className="flex flex-wrap gap-2">
              <Select className="input w-auto" data-testid="access-why-person" aria-label={t('assign.person')} value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">{t('access_guide.pick_person')}</option>{people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
              </Select>
              <Select className="input w-auto" data-testid="access-why-module" aria-label={t('assign.modules')} value={mod} onChange={(e) => setMod(e.target.value)}>
                <option value="">{t('access_guide.pick_module')}</option>{(cat.data?.modules ?? []).map((m) => <option key={m.key} value={m.key}>{nm(m)}</option>)}
              </Select>
              <Select className="input w-auto" data-testid="access-why-region" aria-label={t('assign.regions')} value={reg} onChange={(e) => setReg(e.target.value)}>
                <option value="">{t('access_guide.any_region')}</option>{(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{nm(r)}</option>)}
              </Select>
            </div>
            {verdict && <p className={`mt-2 rounded-md p-2 text-sm ${verdict === 'ok' ? 'bg-doneBg text-doneInk' : 'bg-card2'}`} data-testid="access-why-result">{t(`access_guide.v_${verdict}`)}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
