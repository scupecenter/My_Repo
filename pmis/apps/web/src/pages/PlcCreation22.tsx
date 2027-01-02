import { plc22Client } from '@/api/plc22';
import { Plc22Surface } from '@/components/Plc22Surface';
import { ProjectInitiationPanel } from '@/components/ProjectInitiationPanel';

const client = plc22Client('creation22');

/** PLC project creation and settings foundation (PLC-041..PLC-062): persisted
 *  surface in its place under PMO. One project record and one creation screen;
 *  drafts stay outside execution surfaces until approval and activation. */
export function PlcCreation22() {
  return (
    <>
      <ProjectInitiationPanel />
      <Plc22Surface client={client} title="Project creation and settings (PLC-041..062)" placeHref="/pmo" placeLabel="PMO" />
      <section aria-label="Project initiation" data-testid="project-initiation-card">
        <h2>Project initiation / تأسيس المشروع</h2>
        <p>One creation card and one form, from the projects list or from PMO. An accepted request opens or resumes the same single draft (idempotency); the first save captures identity, type, size, risk, portfolio, source and the PLC template version. The initiation card lists deficiencies with direct links to the owning records (business case, budget, risks, resources, contracts, PLC copy, acceptance) and never copies their plans; each entry is mandatory, optional, not applicable with a reason, or exempted with reason, approver and expiry. Submission freezes the version; approval of the frozen version is separate from activation, activation needs the readiness list (owner, members, dates, budget or exemption, Steering Committee, PLC copy, complete card), and no project becomes active directly. Brief, Charter and PID are generated views over the frozen version. The Steering Committee is formed here as its own explicit formation with meetings and decisions, named delegates and substitutes, and conflict-of-interest recusal from quorum, while every decision is taken on the existing gate and quorum engine. Roles cover sponsor, executive, PMO, project manager, engineers, admin (settings and audit only, no approval bypass) and users. Acceptance, handover, closure and benefit-review records are linked, never copied. AI/Ask may only propose a draft (values, place, attributes, relations, diff, sources) for a permitted human to review and approve by their real permission; it never submits, approves or activates.</p>
        <p>بطاقة إنشاء واحدة ونموذج واحد من قائمة المشاريع أو من مكتب إدارة المشاريع. الطلب المقبول يفتح المسودة نفسها أو يستأنفها دون تكرار، والحفظ الأول يثبت الهوية والنوع والحجم والخطر والمحفظة والمصدر وقالب دورة الحياة ونسخته. بطاقة التأسيس تعرض النواقص بروابط مباشرة إلى السجلات المالكة دون نسخ خططها، وكل بند إلزامي أو اختياري أو غير منطبق بسبب أو معفى بسبب ومعتمد وانتهاء. الإرسال يجمد النسخة، واعتماد النسخة المجمدة منفصل عن التفعيل، والتفعيل يحتاج قائمة الجاهزية، ولا يصبح أي مشروع نشطًا مباشرة. الموجز والميثاق ووثيقة بدء المشروع عروض مولدة من النسخة المجمدة. اللجنة التوجيهية تتشكل هنا تشكيلًا صريحًا مستقلًا باجتماعاتها وقراراتها، مع مفوضين وبدلاء مسمين وتنحي ذي تعارض المصالح عن النصاب، وكل قرار يؤخذ على محرك البوابات والنصاب القائم. الأدوار تشمل الراعي والتنفيذي ومكتب إدارة المشاريع ومدير المشروع والمهندسين والمدير (الإعدادات والتدقيق فقط دون تجاوز للاعتماد) والمستخدمين. سجلات القبول والتسليم والإغلاق ومراجعة المنافع مرتبطة لا منسوخة. الذكاء الاصطناعي يقترح مسودة فقط ليراجعها ويعتمدها إنسان مصرح بصلاحيته الحقيقية، ولا يرسل ولا يعتمد ولا يفعّل أبدًا.</p>
      </section>
      <section aria-label="Mobile project creation" data-testid="plc-creation-mobile">
        <h2>Mobile / الجوال</h2>
        <p>On mobile the same creation steps, deficiency list and effective-setting chain stack in one column; a draft can be opened, resumed and completed, while approval and activation stay separate recorded decisions and sensitive fields stay masked without permission.</p>
      </section>
    </>
  );
}
