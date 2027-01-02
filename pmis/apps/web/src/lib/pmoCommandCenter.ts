type AssistantMode = 'read' | 'recommend' | 'prepare';
export interface AssistantTemplate {
  key: 'steering_meeting' | 'gate_evidence' | 'delay_causes' | 'portfolio_change_impact';
  mode: AssistantMode;
  sourceRoute: string;
  actionRoute: string;
  promptEn: string;
  promptAr: string;
}

/**
 * PMO Assistant templates are deliberately proposal-only. They ride the one Ask
 * door (and its governance/cost controls) and can read, recommend or prepare a
 * draft, but never approve, write or execute an operational action.
 */
export const PMO_COPILOT_TEMPLATES: readonly AssistantTemplate[] = [
  {
    key: 'steering_meeting', mode: 'prepare', sourceRoute: '/steering-committee', actionRoute: '/steering-committee',
    promptEn: 'Prepare a steering committee meeting brief from the authorized records: decisions due, evidence readiness, overdue actions, risks, options and the exact source record for every claim. Draft only; do not approve or send anything.',
    promptAr: 'حضّر موجز اجتماع اللجنة العليا من السجلات المصرح بها: القرارات المستحقة، جاهزية الأدلة، الإجراءات المتأخرة، المخاطر، الخيارات، والسجل الأصلي لكل ادعاء. مسودة فقط؛ لا تعتمد ولا ترسل شيئًا.',
  },
  {
    key: 'gate_evidence', mode: 'read', sourceRoute: '/pmo/gates', actionRoute: '/pmo/gates',
    promptEn: 'Check gate evidence completeness from the authorized records. List present, missing, expired and conflicting evidence with a source link or record reference for each item. Read only; do not change a gate status.',
    promptAr: 'افحص اكتمال أدلة البوابة من السجلات المصرح بها. اذكر الأدلة الموجودة والمفقودة والمنتهية والمتعارضة مع مرجع السجل الأصلي لكل بند. قراءة فقط؛ لا تغيّر حالة البوابة.',
  },
  {
    key: 'delay_causes', mode: 'recommend', sourceRoute: '/pmo', actionRoute: '/pmo/risks',
    promptEn: 'Analyse delay causes from the authorized portfolio, predictive and steering records. Separate proven causes from hypotheses, cite the source record for each, and recommend owner-ready corrective options without applying them.',
    promptAr: 'حلّل أسباب التأخير من سجلات المحفظة والتنبؤ واللجنة المصرح بها. افصل الأسباب المثبتة عن الفرضيات، واذكر السجل الأصلي لكل سبب، واقترح خيارات تصحيح جاهزة للمالك دون تطبيقها.',
  },
  {
    key: 'portfolio_change_impact', mode: 'recommend', sourceRoute: '/portfolios', actionRoute: '/steering-committee',
    promptEn: 'Summarise portfolio change impact from the authorized records: scope, schedule, cost, risk, benefits, dependencies and decisions affected, with the source record for every figure. Recommendation only; do not approve or apply a change.',
    promptAr: 'لخّص أثر تغيير المحفظة من السجلات المصرح بها: النطاق والجدول والتكلفة والمخاطر والمنافع والاعتماديات والقرارات المتأثرة، مع السجل الأصلي لكل رقم. توصية فقط؛ لا تعتمد ولا تطبق تغييرًا.',
  },
] as const;

export function assistantPrompt(template: AssistantTemplate, language: string, focus: string): string {
  const base = language.startsWith('ar') ? template.promptAr : template.promptEn;
  const guardrail = language.startsWith('ar')
    ? 'الصلاحية القصوى: قراءة أو توصية أو تحضير مسودة فقط. ممنوع الكتابة والاعتماد والتنفيذ والإرسال. اذكر عدم اليقين والبيانات المفقودة صراحة.'
    : 'Maximum permission: read, recommend or prepare a draft only. Writing, approving, executing and sending are forbidden. State uncertainty and missing data explicitly.';
  return [base, focus.trim() ? `${language.startsWith('ar') ? 'التركيز' : 'Focus'}: ${focus.trim()}` : '', guardrail]
    .filter(Boolean).join('\n');
}
