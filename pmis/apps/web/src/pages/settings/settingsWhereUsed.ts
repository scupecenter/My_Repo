/**
 * Settings search and "where used" (spec docs/spec/settings-search-where-used.md): for each section of SETTINGS_TABS, the screens, reports and rules that
 * read it, in English and Arabic, with the screen to open when one exists. The search also matches this text, so a person can find a setting by what it does.
 * A test fails when a section has no entry.
 *
 * The registry (migration 9640) is the single source: each key declares its consumers and editor section there,
 * and GET /settings/engine/where-used generates the where-used view from it. `whereUsedFromRegistry` builds the
 * section map from that generated view; the static entries below are the section text seed the generated view
 * overrides per section, so a new key needs a registry row and a screen only, never an edit here.
 */
export interface WhereUsed { en: string; ar: string; to?: string }

export const WHERE_USED: Readonly<Record<string, WhereUsed>> = {
  'connect/messaging': { en: 'Open messaging on the Connect screen: who can start a thread, the attachment types and sizes, mentions and voice notes.', ar: 'المراسلة المفتوحة في شاشة التواصل: من يبدأ محادثة وأنواع المرفقات وأحجامها والإشارات والرسائل الصوتية.', to: '/connect/chat' },
  'connect/channels': { en: 'The channels of the Connect screen: how many people a channel holds, who creates one and who joins.', ar: 'قنوات شاشة التواصل: عدد الأعضاء في القناة ومن ينشئها ومن ينضم إليها.', to: '/connect/chat' },
  'connect/reactions': { en: 'Emoji reactions on Connect messages: the emoji set and who is told.', ar: 'التفاعلات بالإيموجي على رسائل التواصل: مجموعة الإيموجي ومن يُبلَّغ.', to: '/connect/chat' },
  'connect/search': { en: 'Chat search over my Connect threads and channels: the fuzzy pass and the paging.', ar: 'بحث الدردشة في محادثاتي وقنواتي: البحث التقريبي والتصفح.', to: '/connect/chat' },
  'connect/pins': { en: 'Pinned Connect messages: the pin kinds, caps and channel pinning rule.', ar: 'رسائل التواصل المثبتة: أنواع التثبيت والحدود وقاعدة تثبيت القنوات.', to: '/connect/chat' },
  'connect/channel-threads': { en: 'Threads inside Connect channels: auto-follow, flow reply marks and the panel cap.', ar: 'الخيوط داخل قنوات التواصل: المتابعة التلقائية وعلامات الرد وحد اللوحة.', to: '/connect/chat' },
  'connect/presence': { en: 'Connect presence: automatic away, offline grace, visibility and last seen.', ar: 'حضور التواصل: الغياب التلقائي ومهلة عدم الاتصال والظهور وآخر ظهور.', to: '/connect/chat' },
  'connect/link-previews': { en: 'Link preview cards in Connect: caps, fetcher limits, domain lists and the E2E stance.', ar: 'بطاقات معاينة الروابط في التواصل: الحدود وقوائم النطاقات وموقف التشفير.', to: '/connect/chat' },
  'connect/drafts': { en: 'Connect message drafts: the character cap and the client save debounce.', ar: 'مسودات رسائل التواصل: حد الأحرف ومهلة الحفظ.', to: '/connect/chat' },
  'connect/ask': { en: 'The Ask assistant in Connect: daily cap, retention, share-to-thread and modules in scope.', ar: 'مساعد اسأل في التواصل: الحد اليومي والاحتفاظ والمشاركة والوحدات.', to: '/connect/ask' },
  'connect/external': { en: 'External Connect channels with guests by email: invites, lifetime, email bridge and guest cap.', ar: 'قنوات التواصل الخارجية مع ضيوف بالبريد: الدعوات والمدة وجسر البريد وحد الضيوف.', to: '/connect/chat' },
  'connect/advanced': { en: 'Connect advanced: moderation, eDiscovery, DLP, meeting artifacts, project channels, context, analytics, edit history and the E2E boundary.', ar: 'تواصل متقدم: الإشراف والاكتشاف ومنع التسرب وملفات الاجتماعات وقنوات المشاريع والسياق والتحليلات وسجل التعديل وحد التشفير.', to: '/connect/chat' },
  'connect/meetings': { en: 'The Meetings screen: invitations, answers, who edits the minutes and the site minutes carried to the next meeting.', ar: 'شاشة الاجتماعات: الدعوات والردود ومن يحرر المحضر ومحاضر المواقع المنقولة للاجتماع التالي.', to: '/connect/meetings' },
  'pmo/overview': { en: 'The PMO settings landing: portfolios, projects, metrics and rollup on the PMO dashboard.', ar: 'صفحة إعدادات مكتب إدارة المشاريع: المحافظ والمشاريع والمقاييس والتجميع في لوحة المكتب.', to: '/pmo' },
  'pmo/export': { en: 'The default format and contents of the PMO export file from the PMO dashboard.', ar: 'الصيغة الافتراضية ومحتويات ملف تصدير مكتب إدارة المشاريع من لوحة المكتب.', to: '/pmo' },
  'pmo/allocation': { en: 'Allocation limits and overload rules for PMO portfolio planning.', ar: 'حدود التخصيص وقواعد الحمل الزائد لتخطيط محافظ مكتب إدارة المشاريع.', to: '/pmo' },
  'pmo/reports': { en: 'What PMO reports include, including unverified figures, on the PMO dashboard and exports.', ar: 'ما تشمله تقارير مكتب إدارة المشاريع، بما فيه الأرقام غير الموثقة، في اللوحة والتصدير.', to: '/pmo' },
  'pmo/advanced': { en: 'Rounding bound, reconciliation, strategy fit weight, contractor freshness and metrics scope for PMO.', ar: 'حد التقريب والمطابقة ووزن الملاءمة الاستراتيجية وحداثة المقاولين ونطاق المقاييس لمكتب إدارة المشاريع.', to: '/pmo' },
  'mail/mailbox': { en: 'The personal company mailbox on the Mail screen: its address, provider and sync state.', ar: 'البريد الشخصي للموظف في شاشة البريد: العنوان والمزود وحالة المزامنة.', to: '/mail' },
  'mail/module': { en: 'The switch that turns the whole Mail section on or off for everyone.', ar: 'مفتاح تشغيل قسم البريد بالكامل أو إيقافه للجميع.' },
  'mail/shared': { en: 'The shared inboxes of the Mail section and the members who work on each.', ar: 'صناديق البريد المشتركة في قسم البريد والأعضاء الذين يعملون على كل منها.' },
  'sla/rules': { en: 'Task due dates and late flags on My Work, the site task list, the dashboard SLA card and the SLA reports.', ar: 'مواعيد استحقاق المهام وعلامات التأخر في عملي وقائمة مهام الموقع وبطاقة SLA في لوحة المعلومات وتقارير SLA.', to: '/dashboard' },
  'sla/calendar': { en: 'Working days and holidays used when SLA clocks count time, and the delay periods on the dashboard.', ar: 'أيام العمل والعطل التي تحسبها ساعات SLA وفترات التأخير في لوحة المعلومات.' },
  'sla/weights': { en: 'Progress percentages of sites and the dashboard progress, S-curve and Project Status figures.', ar: 'نسب تقدم المواقع وأرقام التقدم ومنحنى S وحالة المشروع في لوحة المعلومات.', to: '/dashboard' },
  'sla/scope-flags': { en: 'The scope flags a scenario rule reads on a site, the site Scope columns and the scenario resolver.', ar: 'أعلام النطاق التي تقرأها قاعدة السيناريو على الموقع وأعمدة النطاق في الموقع ومحلل السيناريو.' },
  'workflow/editor': { en: 'The stages and tasks every site follows, the site task list, the task board and the approval steps.', ar: 'مراحل ومهام كل موقع وقائمة مهام الموقع ولوحة المهام وخطوات الاعتماد.' },
  'workflow/columns': { en: 'The Master columns of the site list and the menus of the site profile.', ar: 'أعمدة الماستر في قائمة المواقع وقوائم ملف الموقع.', to: '/sites' },
  'workflow/sequence': { en: 'Which tasks wait for others (strict or open dates), used when dates are entered on a site and as the default for new sites.', ar: 'أي المهام تنتظر غيرها (صارم أو تواريخ مفتوحة)، ويُستخدم عند إدخال تواريخ الموقع وكافتراضي للمواقع الجديدة.' },
  'workflow/freeze': { en: 'Blocks changes to the stages and tasks of sites that are already running.', ar: 'يمنع تغيير مراحل ومهام المواقع الجارية.' },
  'workflow/idle': { en: 'The idle-task alert sent to owners and shown on My Work.', ar: 'تنبيه المهمة الخاملة المرسل للمسؤولين والظاهر في عملي.' },
  'workflow/board': { en: 'The work-in-progress limits of the task board columns.', ar: 'حدود العمل الجاري لأعمدة لوحة المهام.' },
  'workflow/coverage': { en: 'A check that every step has an approver in the responsibility matrix. Read only.', ar: 'فحص أن لكل خطوة معتمِدًا في مصفوفة المسؤوليات. للقراءة فقط.' },
  'workflow/levels': { en: 'How each kind of record is approved: the two fixed levels and the matrix rules in use. Read only, it changes nothing.', ar: 'كيف يُعتمد كل نوع من السجلات: المستويان الثابتان وقواعد المصفوفة المستخدمة. للقراءة فقط ولا يغير شيئاً.' },
  'workflow/advanced-ops': { en: 'Approval quorum, vendor SLA penalties and scorecards, document version review, and incident investigation. Off by default.', ar: 'نصاب الاعتماد وغرامات وبطاقات أداء المقاولين ومراجعة إصدارات المستندات والتحقيق في الحوادث. معطّل افتراضيًا.' },
  'workflow/simulate': { en: 'A what-if view of who approves a step. Read only, it changes nothing.', ar: 'عرض افتراضي لمن يعتمد خطوة ما. للقراءة فقط ولا يغير شيئًا.' },
  'workflow/approval-limits': { en: 'The most a role may approve at each level, per register. A record above the maximum needs a higher level; an empty list refuses nothing.', ar: 'أقصى مبلغ يمكن للدور اعتماده في كل مستوى ولكل سجل؛ السجل الذي يتجاوز الحد يحتاج مستوى أعلى، والقائمة الفارغة لا ترفض شيئاً.' },
  'registers/columns': { en: 'The columns and forms of every register, the import templates and the exports.', ar: 'أعمدة ونماذج كل سجل وقوالب الاستيراد والتصدير.' },
  'registers/custom': { en: 'Registers the administrator adds. Each one appears in the menu and in the dashboard custom metrics.', ar: 'السجلات التي يضيفها المسؤول. يظهر كل منها في القائمة وفي المؤشرات المخصصة للوحة المعلومات.' },
  'registers/intake': { en: 'Public intake forms: a shareable link per site of a register with a triage queue; outsiders fill the form without an account and the records wait in triage. The link is shown once; replacing it ends the old one.', ar: 'نماذج الاستقبال العامة: رابط قابل للمشاركة لكل موقع من سجل له قائمة فرز؛ يعبئه الخارجيون دون حساب وتنتظر السجلات في الفرز. يظهر الرابط مرة واحدة؛ واستبداله يلغي القديم.' },
  'registers/lists': { en: 'The drop-down choices used by register forms, filters and imports.', ar: 'خيارات القوائم المنسدلة في نماذج السجلات والمرشحات والاستيراد.' },
  'registers/warehouse-lots': { en: 'The warehouse lots option: the lots of receipt and delivery note lines, the stock per lot on the warehouse Stock tab, the first-expiry-first suggestion and the expiry radar.', ar: 'خيار دفعات المستودع: دفعات أسطر الاستلام وأذون التسليم والمخزون لكل دفعة في تبويب المخزون واقتراح الصرف بالأقرب انتهاءً أولاً ورادار انتهاء الصلاحية.', to: '/warehouse' },
  'registers/contractors': { en: 'Which order statuses close an order, used by the contractor performance report and the dashboard procurement card.', ar: 'حالات الطلب التي تُغلقه، وتستخدمها تقارير أداء المقاولين وبطاقة المشتريات.' },
  'registers/gecol': { en: 'The warnings shown on GECOL orders when a record is saved.', ar: 'التحذيرات الظاهرة على طلبات GECOL عند حفظ السجل.' },
  'registers/derive': { en: 'Values copied or calculated from one register into another when a record is saved.', ar: 'قيم تُنسخ أو تُحسب من سجل إلى آخر عند حفظ السجل.' },
  'registers/ready': { en: 'Who is told when an approved record lets the next register start (for example Procurement to HLC).', ar: 'من يُبلَّغ عندما يتيح سجل معتمد بدء السجل التالي (مثل المشتريات إلى HLC).' },
  'registers/team-scope': { en: 'Whether a Procurement order that names a team is accepted: the team specializations and contract against the order scope.', ar: 'قبول طلب مشتريات يسمّي فريقًا: تخصصات الفريق وعقده مقابل نطاق الطلب.' },
  'registers/entity-kinds': { en: 'The names, order and active flag of the kinds of record that links, watches, labels and the related panel point at.', ar: 'أسماء أنواع السجلات وترتيبها وحالة تفعيلها، وهي التي تشير إليها الروابط والمتابعات والتسميات ولوحة السجلات المرتبطة.' },
  'registers/link-types': { en: 'The names, order and active flag of the kinds of link between records, shown in the related panel and the record links of a record.', ar: 'أسماء أنواع الروابط بين السجلات وترتيبها وحالة تفعيلها، وتظهر في لوحة السجلات المرتبطة وروابط السجل.' },
  'registers/file-sources': { en: 'The names, order and active flag of the tables that own stored files, used to list the files of a record.', ar: 'أسماء الجداول المالكة للملفات المخزنة وترتيبها وحالة تفعيلها، وتُستخدم لعرض ملفات السجل.' },
  'registers/issue-map': { en: 'The issue category suggested when an issue is raised from a task.', ar: 'فئة المشكلة المقترحة عند رفع مشكلة من مهمة.' },
  'registers/meeting-carry': { en: 'Carry open actions: shows a Carry open actions button on a meeting in entry that copies the open actions of the previous meeting of the same title and region into it. Off by default.', ar: 'ترحيل الإجراءات المفتوحة: يظهر زر ترحيل الإجراءات المفتوحة في اجتماع قيد الإدخال ينسخ إليه الإجراءات المفتوحة من الاجتماع السابق بالعنوان والمنطقة نفسيهما. متوقف افتراضيا.' },
  'registers/acceptance': { en: 'Acceptance tests: whether a failed test opens a snag, whether a passed test releases a gate, and whether the first-time pass rate joins the contractor report. All off by default.', ar: 'اختبارات القبول: هل يفتح الاختبار الفاشل عيبًا، وهل يفتح الاختبار الناجح بوابة، وهل تظهر نسبة النجاح من أول مرة في تقرير المقاولين. الكل معطّل افتراضيًا.' },
  'registers/link-health': { en: 'Broken and missing links between register records, checked on the register link column and by the final check.', ar: 'الروابط المعطلة والمفقودة بين سجلات السجلات، تُفحص في عمود ربط السجل وفي الفحص النهائي.' },
  'registers/final-check': { en: 'The full data check run before handover: its results on the final check screen and the export it signs off.', ar: 'الفحص الكامل للبيانات قبل التسليم: نتائجه في شاشة الفحص النهائي والتصدير الذي يعتمد عليه.' },
  'registers/recycle': { en: 'Deleted records kept for restore. Read and restore only.', ar: 'السجلات المحذوفة المحفوظة للاسترجاع. قراءة واسترجاع فقط.' },
  'documents/types': { en: 'The document slots of tasks, the document library, the upload checks and the dashboard document figures.', ar: 'خانات مستندات المهام ومكتبة المستندات وفحوص الرفع وأرقام المستندات في لوحة المعلومات.' },
  'documents/forms': { en: 'The form templates people fill in on tasks and records.', ar: 'قوالب النماذج التي يملؤها الناس في المهام والسجلات.' },
  'documents/archive': { en: 'What is moved to the archive and when, shown in the document archive.', ar: 'ما يُنقل إلى الأرشيف ومتى، ويظهر في أرشيف المستندات.' },
  'documents/media': { en: 'The photo and file rules (types and sizes) used by uploads.', ar: 'قواعد الصور والملفات (الأنواع والأحجام) المستخدمة في الرفع.' },
  'documents/pages': { en: 'The switch and the size limit of the wiki pages people read and write.', ar: 'مفتاح تشغيل صفحات الويكي التي يقرؤها الناس ويكتبونها وحدّ حجم نصها.' },
  'documents/numbering': { en: 'The numbers given to documents and records when they are created.', ar: 'الأرقام الممنوحة للمستندات والسجلات عند إنشائها.' },
  'documents/search': { en: 'The text search index of documents, used by the document search.', ar: 'فهرس البحث النصي للمستندات، ويستخدمه بحث المستندات.' },
  'documents/legal-holds': { en: 'The legal holds placed on a site or a file: a held file cannot be withdrawn or moved until the hold is released.', ar: 'الحجوزات القانونية على موقع أو ملف: لا يمكن سحب الملف المحجوز أو نقله حتى يُرفع الحجز.' },
  'data/start': { en: 'The project start checklist: the standard set-up steps of a new project, read from what exists now, each opening the screen that owns it.', ar: 'قائمة بدء المشروع: خطوات الإعداد القياسية لمشروع جديد، مقروءة من الموجود حالياً، وكل خطوة تفتح الشاشة المالكة لها.' },
  'data/imports': { en: 'The import screens for registers and sites, and the duplicate checks of an import.', ar: 'شاشات الاستيراد للسجلات والمواقع وفحوص التكرار فيه.' },
  'data/mapping': { en: 'How the columns of an uploaded template map to register fields during import.', ar: 'كيفية ربط أعمدة القالب المرفوع بحقول السجل أثناء الاستيراد.' },
  'data/historical': { en: 'The historical load rules: which old records skip the usual checks.', ar: 'قواعد التحميل التاريخي: السجلات القديمة التي تتخطى الفحوص المعتادة.' },
  'data/counts': { en: 'The GECOL and HLC counts shown on site profiles and the dashboard.', ar: 'أعداد GECOL وHLC الظاهرة في ملفات المواقع ولوحة المعلومات.' },
  'data/export': { en: 'The scheduled exports and who receives them.', ar: 'التصديرات المجدولة ومن يستلمها.' },
  'data/bundle': { en: 'The settings bundle: download the whole-object settings as one JSON file, and load a file back with a diff of every change before anything is written. Reads and writes go through the existing settings endpoints, so rights, validation and the audit log are the ones of each settings screen. System administrators only.', ar: 'حزمة الإعدادات: تنزيل إعدادات الكائن كاملة في ملف JSON واحد، وإعادة تحميل ملف مع عرض فروق كل تغيير قبل كتابة أي شيء. القراءة والكتابة تمر عبر نقاط الإعدادات القائمة نفسها، فالصلاحيات والتحقق وسجل التدقيق هي نفسها لكل شاشة إعدادات. لمسؤولي النظام فقط.' },
  'data/masking': { en: 'The masked fields list: fields named here never enter an AI prompt or the BI feed, by scope. System administrators only.', ar: 'قائمة الحقول المقنّعة: الحقول المسماة هنا لا تدخل أبداً في موجّه الذكاء الاصطناعي ولا في موجز ذكاء الأعمال، بحسب النطاق. لمسؤولي النظام فقط.' },
  'data/bi': { en: 'The BI feed: the datasets a BI tool reads as paged JSON under a named owner with a reports:bi_read token.', ar: 'موجز ذكاء الأعمال: مجموعات البيانات التي تقرؤها أداة BI على هيئة JSON مقسّم إلى صفحات عبر حساب مالك مُسمّى برمز reports:bi_read.' },
  'data/structure': { en: 'Editing the site structure through a template instead of one by one.', ar: 'تعديل هيكل الموقع عبر قالب بدل التعديل واحدًا واحدًا.' },
  'data/quality': { en: 'The data quality report and the checks it runs on registers and sites.', ar: 'تقرير جودة البيانات والفحوص التي يجريها على السجلات والمواقع.' },
  'data/reset': { en: 'Clears test data before go-live. System administrators only.', ar: 'يمسح بيانات التجربة قبل الإطلاق. لمسؤولي النظام فقط.' },
  'data/health': { en: 'Read-only overview of system health: the health answer, the mail queue, the last run of each job and the last deployment. System administrators only.', ar: 'نظرة للقراءة فقط على صحة النظام: حالة الصحة وطابور البريد وآخر تشغيل لكل مهمة وآخر نشر. لمسؤولي النظام فقط.' },
  'data/changes': { en: 'Read-only list of changes made to the settings: who, what, when and why, with the value before and after. System administrators only.', ar: 'قائمة للقراءة فقط بالتغييرات التي جرت على الإعدادات: من ومتى ولماذا، مع القيمة قبل التغيير وبعده. لمسؤولي النظام فقط.' },
  'data/training': { en: 'Training mode: a banner at the top of every screen. It changes no data, mail, notifications or permissions. System administrators only.', ar: 'وضع التدريب: شريط أعلى كل شاشة. لا يغير بيانات ولا بريداً ولا إشعارات ولا صلاحيات. لمسؤولي النظام فقط.' },
  'data/schedules': { en: 'The hour of the four nightly jobs (daily job, storage purge, malware rescan, log integrity check) in the organisation time zone, and a run-now button for each job with a reason. Intervals stay in the code; the on/off switches stay in Logs > Job runs. System administrators only.', ar: 'ساعة المهام الليلية الأربع (المهمة اليومية، تنظيف التخزين، إعادة فحص البرمجيات الخبيثة، فحص سلامة السجل) بتوقيت المؤسسة، وزر تشغيل الآن لكل مهمة مع سبب. الفواصل تبقى في الشيفرة ومفاتيح التشغيل في السجلات، تشغيل المهام. لمسؤولي النظام فقط.' },
  'data/values': { en: 'Numbers the system already used and no screen edited: how long an invitation link lasts, how long drafts are kept, how many days back a missed dashboard snapshot is caught up, and the waits before a failed mail is tried again.', ar: 'أرقام يستخدمها النظام ولم تكن لها شاشة تعديل: مدة صلاحية رابط الدعوة، ومدة حفظ المسودات، وعدد الأيام التي يُستدرك فيها لقطة لوحة المعلومات الفائتة، وفترات الانتظار قبل إعادة محاولة بريد فاشل.' },
  'data/file-limits': { en: 'Four numbers that sat in the code: the largest company file, the most items in one media export, the minutes a person counts as online, and the rows the finance controls list. Import limits from the server environment are shown read-only.', ar: 'أربعة أرقام كانت ثابتة في الشيفرة: أكبر ملف للشركة، وأكبر عدد عناصر في تصدير وسائط واحد، ودقائق الاتصال، وعدد صفوف الضوابط المالية. حدود الاستيراد من بيئة الخادم تظهر للقراءة فقط.' },
  'data/scoped': { en: 'The settings lists: system defaults, and the values of one project, one user or one device. A person sees the first value found: user, device, project, global, system. The global list is read only.', ar: 'قوائم الإعدادات: افتراضيات النظام، وقيم مشروع أو مستخدم أو جهاز واحد. يرى الشخص أول قيمة يجدها: المستخدم ثم الجهاز ثم المشروع ثم العام ثم النظام. القائمة العامة للقراءة فقط.' },
  'data/report-library': { en: 'The report library folders and tags: the folder tree and the tag registry that organise the reports, with their counts. Adding, renaming, merging or removing a folder or tag is audited and needs a reason; nothing is organised by itself. System administrators only.', ar: 'مجلدات مكتبة التقارير ووسومها: شجرة المجلدات وسجل الوسوم التي تنظّم التقارير مع أعدادها. إضافة مجلد أو وسم أو إعادة تسميته أو دمجه أو حذفه مدقّق ويحتاج سبباً، ولا شيء يُنظَّم وحده. لمسؤولي النظام فقط.' },
  'alerts/overview': { en: 'One card per alert area (expiry, due dates, SLA, rules, channels, quiet time, jobs), each opening the section that holds its settings.', ar: 'بطاقة لكل مجال تنبيه (الانتهاء والاستحقاق وSLA والقواعد والقنوات ووقت الهدوء والمهام) تفتح القسم الذي فيه إعداداته.' },
  'alerts/expiry': { en: 'Per source: on or off, which date field, the lead times, who is noticed and whether the notice repeats. Only people who already have access to the record are noticed. System administrators only.', ar: 'لكل مصدر: تشغيل أو إيقاف، وحقل التاريخ، ومدد التنبيه، ومن يصله الإشعار، وهل يتكرر. لا يصل الإشعار إلا لمن لديه صلاحية الوصول للسجل أصلاً. لمديري النظام فقط.' },
  'alerts/policy': { en: 'Who is notified and how (in the app, mail, push) for each kind of event.', ar: 'من يُبلَّغ وكيف (في التطبيق أو البريد أو الدفع) لكل نوع حدث.' },
  'alerts/threads': { en: 'Replies under a comment and comments on one field of a record, and whether the author is told when a comment is answered. System administrators only.', ar: 'الردود تحت التعليق والتعليقات على حقل واحد من السجل، وهل يُبلَّغ كاتب التعليق عند الرد عليه. مديرو النظام فقط.' },
  'alerts/mail': { en: 'The kinds of mail the system sends and their wording.', ar: 'أنواع الرسائل البريدية التي يرسلها النظام وصياغتها.' },
  'alerts/outbound': { en: 'Sends chosen notifications to a webhook or an email address (kind, title, ids and link only). Off until turned on. System administrators only.', ar: 'يرسل إشعارات مختارة إلى webhook أو بريد إلكتروني (النوع والعنوان والمعرّفات والرابط فقط). متوقف حتى يُشغَّل. لمسؤولي النظام فقط.' },
  'alerts/inbound': { en: 'Lets another system send records to a register through a signed address. Off until turned on, and in dry run first. System administrators only.', ar: 'يتيح لنظام آخر إرسال سجلات إلى سجل عبر عنوان موقّع. متوقف حتى يتم تفعيله، وبتجربة أولا. لمديري النظام فقط.' },
  'alerts/access-requests': { en: 'The wording shown to a person who asks for access to a page, and the texts of the decision notice. System administrators only.', ar: 'الصياغة التي تظهر لمن يطلب الوصول إلى صفحة، ونصوص إشعار القرار. لمديري النظام فقط.' },
  'alerts/rules': { en: 'Alert rules that watch the data and notify people when a condition holds.', ar: 'قواعد تنبيه تراقب البيانات وتُبلغ الناس عند تحقق شرط.' },
  'alerts/automation-flows': { en: 'Rules of the form "when a record reaches a state or a date, then notify", built from a closed list of triggers and one action, with a log of each run. System administrators only.', ar: 'قواعد بصيغة «عندما يصل سجل إلى حالة أو تاريخ، أبلغ» تُبنى من قائمة مغلقة من المحفزات وإجراء واحد، مع سجل لكل تشغيل. مديرو النظام فقط.' },
  'alerts/automation': { en: 'Ready-made "when ... then" automations over the alert rules, with a log of each run. The only action is a notification. System administrators only.', ar: 'أتمتة جاهزة بصيغة «عندما ... إذن» فوق قواعد التنبيه مع سجل لكل تشغيل. الإجراء الوحيد إشعار. مديرو النظام فقط.' },
  'alerts/triggers': { en: 'Per declared link, a daily proposal of a new version of the linked record when a date or list field differs. It never writes a record. System administrators only.', ar: 'لكل رابط معلن، اقتراح يومي لإصدار جديد من السجل المرتبط عندما يختلف حقل تاريخ أو قائمة. لا يكتب أي سجل بنفسه. مديرو النظام فقط.' },
  'alerts/push': { en: 'Web push: the keys and whether browsers can subscribe.', ar: 'الدفع عبر المتصفح: المفاتيح وإمكانية اشتراك المتصفحات.' },
  'security/staff': { en: 'Which staff fields each role can see on people screens.', ar: 'حقول الموظفين التي يراها كل دور في شاشات الأشخاص.' },
  'security/retention': { en: 'How long logs are kept before they are cleared.', ar: 'مدة حفظ السجلات قبل مسحها.' },
  'security/dlp': { en: 'The months of history covered by the data-leak rules on exports and downloads.', ar: 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات في التصدير والتنزيل.' },
  'security/locks': { en: 'The lock keys of the security section: who can lock and unlock.', ar: 'مفاتيح القفل في قسم الأمان: من يستطيع القفل وفتح القفل.' },
  'security/limits': { en: 'The operational limits of the system, applied across screens and jobs.', ar: 'الحدود التشغيلية للنظام، وتُطبق في الشاشات والمهام.' },
  'security/alerts': { en: 'The security alert rules and what they flag.', ar: 'قواعد تنبيهات الأمان وما تُبلغ عنه.' },
  'security/support': { en: 'Time-limited support access to the workspace.', ar: 'وصول الدعم المحدود بوقت إلى مساحة العمل.' },
  'security/newdevice': { en: 'The code asked when someone signs in from a new device.', ar: 'الرمز المطلوب عند تسجيل الدخول من جهاز جديد.' },
  'security/passkeys': { en: 'Whether people may sign in with passkeys.', ar: 'هل يستطيع الناس تسجيل الدخول بمفاتيح المرور.' },
  'security/signinblock': { en: 'Pauses sign-in for everyone except System Admins, for example during an incident.', ar: 'إيقاف تسجيل الدخول مؤقتاً للجميع باستثناء مديري النظام، مثلاً أثناء حادث.' },
  'security/explain': { en: 'Who may ask why a person can see a record, and whether each look at a record is logged.', ar: 'من يستطيع أن يسأل لماذا يرى شخص ما سجلاً، وهل يُسجَّل كل اطلاع على سجل.' },
  'security/review': { en: 'Which people hold access that should be looked at again, and the record of each review.', ar: 'من يملك صلاحيات تحتاج إلى مراجعة جديدة، وسجل كل مراجعة.' },
  'security/viewlog': { en: 'Who looked at which record and when: the log behind "who viewed this".', ar: 'من اطلع على أي سجل ومتى: السجل الذي تقوم عليه خاصية "من اطلع على هذا".' },
  'security/pages': { en: 'Which people and roles may open the pages of the security settings.', ar: 'من هم الأشخاص والأدوار الذين يستطيعون فتح صفحات إعدادات الأمان.' },
  'security/tokens': { en: 'Whether people may make personal read-only API tokens, how long they last and how many each person may hold.', ar: 'هل يستطيع الناس إنشاء رموز API شخصية للقراءة فقط، ومدة صلاحيتها، وعدد الرموز المسموح لكل شخص.' },
  'security/emailin': { en: 'Turns incoming email into review drafts, with the allowed senders and the gateway token.', ar: 'تحويل البريد الوارد إلى مسودات للمراجعة، مع المرسلين المسموح بهم ورمز البوابة.' },
  'security/guests': { en: 'Whether guest access is on: limited outside accounts that end on a date.', ar: 'هل الوصول للضيوف مفعّل: حسابات خارجية محدودة تنتهي في تاريخ محدد.' },
  'screens/marketplace-approvals': { en: 'Requests to install, remove, suspend, resume or roll back a marketplace part, with who asked, who approved and who applied; the release records with their security scan and compatibility check. System administrators only.', ar: 'طلبات تثبيت أو إزالة أو تعليق أو استئناف أو تراجع عن جزء من سوق الإضافات، ومن طلب ومن وافق ومن نفّذ؛ وسجلات الإصدارات مع فحصها الأمني وفحص التوافق. لمديري النظام فقط.' },
  'screens/dashboard': { en: 'The dashboard: targets, KPI colours, the cards of each tab and their order, health bands, custom metrics.', ar: 'لوحة المعلومات: المستهدفات وألوان المؤشرات وبطاقات كل تبويب وترتيبها وحدود الصحة والمؤشرات المخصصة.', to: '/dashboard' },
  'screens/tables': { en: 'The Display menu of the tables: default columns, density and page size.', ar: 'قائمة العرض في الجداول: الأعمدة الافتراضية والكثافة وحجم الصفحة.' },
  'screens/records': { en: 'How a record opens (page, side panel or dialog). Personal to each user.', ar: 'طريقة فتح السجل (صفحة أو لوحة جانبية أو نافذة). شخصي لكل مستخدم.' },
  'screens/daily-plan': { en: 'The My Work Daily Plan: what it lists and in what order.', ar: 'الخطة اليومية في عملي: ما تعرضه وبأي ترتيب.' },
  'ai/config': { en: 'The AI connection: the mode (off / read only / read and write, off by default), the active provider (a local server or an external provider) with its endpoint, model list and timeout, the per-feature switches, the daily limits and the per-use audit.', ar: 'اتصال الذكاء الاصطناعي: الوضع (مغلق / قراءة فقط / قراءة وكتابة، مغلق افتراضيًا) والمزوّد الفعّال (خادم محلي أو مزوّد خارجي) مع عنوانه وقائمة نماذجه ومهلته ومفاتيح الميزات والحدود اليومية وسجل كل استخدام.' },
  'screens/goals': { en: 'The goals and targets shown in the goals progress card.', ar: 'الأهداف والمستهدفات في بطاقة تقدم الأهداف.' },
  'screens/pm-schedules': { en: 'The preventive maintenance schedules and the tasks they generate.', ar: 'جداول الصيانة الوقائية والمهام التي تولدها.' },
  'screens/motion': { en: 'Animation on every screen. Reduces motion for people who prefer it.', ar: 'الحركة في كل الشاشات. تقليلها لمن يفضل ذلك.' },
  'screens/login': { en: 'The text and notice on the sign-in page.', ar: 'نص وإشعار صفحة تسجيل الدخول.' },
  'screens/interface': { en: 'The initials avatar in the top bar and lists, and the New badges beside features.', ar: 'صورة الأحرف الأولى في الشريط العلوي والقوائم وشارات جديد بجانب الميزات.' },
  'screens/data-hub': { en: 'The Data hub landing page: which widgets it shows and the view people see first.', ar: 'صفحة مركز البيانات: الأدوات التي تعرضها والعرض الذي يراه الناس أولًا.' },
  'screens/finance-hub': { en: 'The Finance hub: which cards it shows and the advance and invoice-aging warning limits.', ar: 'مركز المالية: البطاقات التي يعرضها وحدود تحذير السلف وتقادم الفواتير.' },
  'screens/field-mode': { en: 'The narrow offline screen for site teams: read tasks, add snag photos and submit a fix. Off by default; the distance unit to sites is set here. Nothing is approved offline.', ar: 'الشاشة الضيقة دون اتصال لفرق المواقع: قراءة المهام وإضافة صور الملاحظات وإرسال الإصلاح. متوقفة افتراضيًا، وتُضبط هنا وحدة المسافة إلى المواقع. لا يُعتمد أي شيء دون اتصال.' },
  'screens/field-forms': { en: 'The kinds of form a site team fills in Field mode, with or without a connection: the fields of each kind and whether it is signed on the screen. Saved with a reason and a step-up.', ar: 'أنواع النماذج التي يملؤها فريق الموقع في وضع الميدان، بتوصيل أو بدونه: حقول كل نوع وهل يُوقَّع على الشاشة. يُحفظ بسبب وتحقق إضافي.' },

  'screens/capacity': { en: 'The crews, their skills and the person-days each task needs, used by the capacity planning screen to compare planned work with what the crews can give. Tasks without an effort entry add no load.', ar: 'الفرق ومهاراتها وأيام العمل التي تحتاجها كل مهمة، وتستخدمها شاشة تخطيط القدرة للمقارنة بين العمل المخطط وما تستطيع الفرق تقديمه. المهام دون تقدير جهد لا تضيف أي حمل.' },
  'screens/attendance': { en: 'Clock-in and clock-out with GPS at the site (off by default): the radius, what happens beyond it, the accuracy floor and the shifts. The daily report, off-site decisions and the monthly payroll file are here.', ar: 'بصمة الحضور والانصراف بالموقع الجغرافي في الموقع (معطّلة افتراضيًا): نصف القطر وما يحدث خارجه وحدّ الدقة والورديات. التقرير اليومي وقرارات خارج الموقع وملف الرواتب الشهري هنا.' },

  'screens/time-tracking': { en: 'The weekly timesheet in My Work: hours per task and day, an optional timer, submit for the week. Off by default; the daily maximum, week start and note rule are set here. Nothing changes for anyone while it is off.', ar: 'سجل الساعات الأسبوعي في عملي: ساعات لكل مهمة ولكل يوم، ومؤقت اختياري، وإرسال الأسبوع. متوقف افتراضيًا؛ يُضبط هنا الحد الأقصى اليومي وبداية الأسبوع وشرط الملاحظة. لا يتغير شيء لأي شخص ما دام متوقفًا.' },

  'screens/map': { en: 'The site map: base layer, colours and pins, on the dashboard and the sites screen.', ar: 'خريطة المواقع: الطبقة الأساسية والألوان والدبابيس في لوحة المعلومات وشاشة المواقع.', to: '/dashboard' },
  'screens/projects': { en: 'The project picker after sign-in, the project switcher in the top bar, the default project and the cross-project and portfolio rules (all off until switched on here).', ar: 'اختيار المشروع بعد تسجيل الدخول ومبدّل المشروع في الشريط العلوي والمشروع الافتراضي وقواعد الروابط بين المشاريع والمحفظة (كلها متوقفة حتى تُفعَّل هنا).', to: '/projects' },
  'screens/rag': { en: 'The RAG thresholds: the green, amber and red bands of every threshold context of the app, in one store.', ar: 'عتبات الألوان: نطاقات الأخضر والكهرماني والأحمر لكل سياقات العتبات في التطبيق، في مخزن واحد.', to: '/dashboard' },
  'screens/weather': { en: 'The weather forecast per site on the site map and the Daily Plan: on or off, the free source, forecast days, refresh interval and the rain, wind and heat limits.', ar: 'توقعات الطقس لكل موقع على خريطة المواقع وفي الخطة اليومية: التشغيل أو الإيقاف والمصدر المجاني وأيام التوقع وفترة التحديث وحدود المطر والرياح والحرارة.', to: '/dashboard' },
  'data/registry': { en: 'The settings registry: every declared settings key with its scopes, default, current value and where it is used; an administrator edits a layer here with a reason. System administrators only.', ar: 'سجل الإعدادات: كل مفتاح إعداد معلن مع نطاقاته وافتراضيه وقيمته الحالية وأين يُستخدم؛ يحرّر المدير طبقة هنا مع سبب. لمديري النظام فقط.' },
  'data/external-services': { en: 'The external services checklist: which outside services the system is connected to and what each one still needs before it can be switched on. System administrators only.', ar: 'قائمة الخدمات الخارجية: ما الخدمات الخارجية المرتبطة بالنظام وما الذي ينقص كل واحدة قبل تفعيلها. لمديري النظام فقط.' },
  'data/settings-health': { en: 'Settings health: the completeness of the settings registry and the declared defaults that differ from the shipped ones. System administrators only.', ar: 'صحة الإعدادات: اكتمال سجل الإعدادات والافتراضيات المعلنة التي تختلف عن الافتراضيات المشحونة. لمديري النظام فقط.' },
  'access': { en: 'Users, assignments, roles, permission profiles, groups, delegation and the responsibility matrix.', ar: 'المستخدمون والإسنادات والأدوار وملفات الصلاحيات والمجموعات والتفويض ومصفوفة المسؤوليات.' },
  'identity': { en: 'The workspace name, logo and design shown to everyone.', ar: 'اسم مساحة العمل وشعارها وتصميمها الظاهر للجميع.' },
  'connect/mobile': { en: 'The Connect Mobile app for every employee: distribution (APK/AAB and IPA), sign-in and device rules, offline work, GPS attendance, push notifications, the marketplace cards and the release settings. Off by default; nothing changes for anyone while it is off.', ar: 'تطبيق Connect Mobile لكل موظف: التوزيع (APK/AAB وIPA) وقواعد تسجيل الدخول والأجهزة والعمل دون اتصال وحضور GPS وإشعارات الدفع وبطاقات المتجر وإعدادات الإصدار. متوقف افتراضيًا؛ لا يتغير شيء لأي شخص ما دام متوقفًا.', to: '/admin/settings/connect/mobile' },
};

/** One generated where-used row of GET /settings/engine/where-used (9640). */
interface RegistryWhereUsedRow {
  key: string;
  group: string;
  section: string | null;
  screen: string | null;
  consumers: { surface: string; route: string | null; en: string | null; ar: string | null }[];
}

/** Build the section where-used map from the registry-generated rows, overriding the static seed per section. */
export function whereUsedFromRegistry(rows: readonly RegistryWhereUsedRow[]): Readonly<Record<string, WhereUsed>> {
  const out: Record<string, WhereUsed> = { ...WHERE_USED };
  for (const row of rows) {
    if (!row.section) continue;
    const en = row.consumers.map((c) => c.en).filter(Boolean).join(' ');
    const ar = row.consumers.map((c) => c.ar).filter(Boolean).join(' ');
    if (!en && !ar) continue;
    const to = row.consumers.find((c) => c.route)?.route ?? undefined;
    out[row.section] = { en: en || out[row.section]?.en || '', ar: ar || out[row.section]?.ar || '', ...(to ? { to } : {}) };
  }
  return out;
}
