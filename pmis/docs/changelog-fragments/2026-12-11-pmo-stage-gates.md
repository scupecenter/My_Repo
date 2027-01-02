# 2026-12-11 — Stage gates + decision rights + maturity ladder (PMO-03)

Stage gates for projects and sites, with decision rights and a maturity ladder.

## English

- Five stage gates (idea, business case, plan, execution, closure) with entry and exit evidence.
  One documented decision per gate — go, kill, hold or recycle — moves a project or a site, and
  the latest decision per gate is the state.
- Decision rights read the live PMO type setting: System Admins always decide; a gate with an
  attached quorum policy is decided by its voters through the existing quorum engine (votes are
  scoped to the gate, so approval never carries to another gate); under Strategic the portfolio
  gates stay with System Admins; under Supportive the linked goal owner decides, or a settings
  admin, and exit evidence is guidance; under Controlling a settings admin approves, compliance
  evidence is mandatory and a passed gate is locked; under Directive a settings admin decides and
  manages directly and may hold or recycle a passed gate to reopen it. Every feature and setting
  stays available in every type, and switching the type loses nothing.
- A recorded gate decision is delivered through the unified notification engine to the System
  Admins, the linked goal owner and the attached quorum voters, except the decider.
- Decisions may link an existing goal (OKRs) and the state carries its health. The maturity
  ladder runs 1–5 with an editable target (default 3).
- Settings > Workflow > Advanced operations shows the live type (read-only), the maturity target,
  the gates and the ladder.

## العربية

- خمس بوابات مرحلية (فكرة، دراسة الجدوى، الخطة، التنفيذ، الإغلاق) مع أدلة دخول وخروج. قرار موثق
  واحد لكل بوابة — متابعة أو إيقاف أو تعليق أو إعادة — يحرّك المشروع أو الموقع، وآخر قرار لكل
  بوابة هو الحالة.
- صلاحيات القرار تقرأ إعداد نوع مكتب إدارة المشاريع الحالي: مديرو النظام يقررون دائمًا؛ والبوابة
  ذات سياسة النصاب المرفقة يقررها ناخبوها عبر محرك النصاب الحالي (التصويت خاص بكل بوابة فلا
  ينتقل الاعتماد إلى بوابة أخرى)؛ وفي النوع الاستراتيجي تبقى بوابات المحفظة لمديري النظام؛ وفي
  النوع الداعم يقرر مالك الهدف المرتبط أو مدير الإعدادات وأدلة الخروج إرشادية؛ وفي النوع
  الضابط يعتمد مدير الإعدادات وأدلة الامتثال إلزامية والبوابة المجتازة مقفلة؛ وفي النوع
  التوجيهي يقرر مدير الإعدادات ويدير مباشرة ويمكنه تعليق بوابة مجتازة أو إعادتها لفتحها. كل
  المزايا والإعدادات متاحة في كل الأنواع، وتبديل النوع لا يفقد شيئًا.
- يُسلَّم قرار البوابة المسجل عبر محرك التنبيهات الموحد إلى مديري النظام ومالك الهدف المرتبط
  وناخبي النصاب المرفق، عدا صاحب القرار.
- يمكن ربط القرار بهدف قائم (الأهداف والنتائج الرئيسية) وتحمل الحالة صحته. سلم النضج من 1 إلى 5
  بهدف قابل للتعديل (الافتراضي 3).
- صفحة الإعدادات > سير العمل > العمليات المتقدمة تعرض النوع الحالي (للقراءة فقط) وهدف النضج
  والبوابات والسلم.
- Architecture P4/P5: stage-gate `go` decisions consume the #3865 governance-limit doors (guarded, OFF by default) and emit `gate_decided` to the #3471 orchestration intake with a canonical occurrence key.
