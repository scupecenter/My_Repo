# Project Master Rebuild — سجل القرارات

Status (checked against main 2026-12-04): historical decision log from the rebuild from the Excel workbook. It makes no build claim; the code is the current truth.

## المراجع
- Master: ورقة Master في `GSDN_Master_Rebuilt.xlsx` (تنسخ حرفياً: الشكل، التقسيم، الألوان، الخط، الدمج، التجميد، الفلتر).
- القواعد: `GSDN_Master_Specification.xlsx` (43 ورقة).
- الشكل البصري للأوراق: `GSDN_Site_Master.xlsx` (الملف القديم).

## القرارات المعتمدة
| # | القرار | التاريخ |
|---|---|---|
| D1 | قائمة الأوراق والدمج والحذف في `GSDN_Master_Rebuilt` نهائية. | 2026-10-18 |
| D2 | التصميم البصري للأوراق (Dashboard وSLA وWH وغيرها) يتبع الملف القديم، فهو أفضل من تصميم Rebuilt، مع تطبيق المحتوى والقواعد الجديدة. | 2026-10-18 |
| D3 | لا تُنقل أي بيانات قديمة، باستثناء Risk Register: ينقل ببياناته، بالشكل القديم، مع تعديل الأعمدة لتطابق الملف الجديد. | 2026-10-18 |
| D4 | لا تُنسخ أي معادلة أو رابط من أي ملف قديم. كل المعادلات والروابط تُكتب من جديد في ملف جديد. | 2026-10-18 |
| D5 | في كل الأوراق ما عدا Master: تُحذف الأعمدة المكررة، والأعمدة التي بلا قيمة، والتفاصيل التي لا تؤثر في العمل. يُحتفظ بالمهم فقط. | 2026-10-18 |
| D6 | عرض أعمدة التواريخ يتبع المواصفة: صيغة `[$-en-US]mmmm d, yyyy`، وتوسيع الأعمدة الضيقة إلى 14.75. | 2026-10-18 |
| D7 | القوائم المرجعية تنقل كاملة إلى ورقة Setting، بنفس أسماء الجداول والأسماء المعرّفة. | 2026-10-18 |
| D8 | الدوال المستخدمة لا تسبب مشاكل ولا تضخم الحجم. التحسين جزء من البناء نفسه، لا مرحلة لاحقة. | 2026-10-18 |
| D9 | طريقة العمل: سؤال واحد في كل مرة، ولا يُبنى شيء قبل الإجابة. | 2026-10-18 |
| D10 | (إجابة Q1) معمارية الحساب: الحل الموزّع. كل سجل يحسب نتيجته للموقع في أعمدة مساعدة داخل ورقته، وورقتا SLA وBaseline تحسبان صفوف المواقع داخلهما، وMaster يقرأ بمطابقة مباشرة واحدة على Site ID. النتائج المشتركة بين الأوراق وحدها توضع في ورقة حساب صغيرة. لا معادلات مصفوفة لكل خلية، ولا Site Calc بـ 494 عموداً. | 2026-10-18 |
| D11 | (إجابة Q2) Setting على تصميم الملف القديم: Parameters والعطل والموظفون والتقويم في الأعلى، ثم صف رؤوس واحد لكل القوائم. كل قائمة في عمود وتبقى جدولاً مستقلاً يتمدد للأسفل. القوائم مجمعة حسب الورقة التي تستخدمها. | 2026-10-18 |
| D13 | (إجابة Q3) جدول Parameters يضم 13 بنداً: Report Date، وCW DLP 90 يوماً، وTE DLP 12 شهراً، وDateMin = 2020-01-01، وDateMax = 2035-12-31، وExpiring alert = 30 يوماً تقويمياً (بند واحد لكل التصاريح والعقود، ومنها عقود المواقع)، وحدود المخاطر 15 / 10 / 5، وحدود الإحداثيات الأربعة، وMW RSL tolerance = 2 dB (يُستخدم في Data Quality وفي قسم Quality بالداشبورد). حُذفت 7 بنود قديمة: Report Date (effective)، وContractor contract expiry، وDefault team capacity، وClock-in radius، وIssue age thresholds مع Issue critical score، وAzimuth tolerance، وTilt tolerance. التقويم الأسبوعي يبقى (الجمعة والسبت راحة). | 2026-10-18 |
| D14 | (إجابة Q4) جدول الموظفين بأعمدة Name وRole وRegion وStatus، مع عمودين مساعدين مطويين يبنيان قائمة الموظفين النشطين. حُذف Track وPhone. يُسلَّم الجدول فارغاً. | 2026-10-18 |
| D15 | القوائم المنسدلة مهمة جداً، ولا يُحذف منها شيء دون سؤال، ولو كانت مكررة أو تبدو غير مهمة. قوائم Rebuilt هي المحدّثة، وتُتخذ أساساً مقابل القديم. | 2026-10-18 |
| D16 | في كل الأوراق، العمود الذي يقرأ بياناته تلقائياً من ورقة أخرى أو يُحسب يكون رأسه رمادياً كما في المواصفة: Background 2، Darker 25%، وخط أسود. | 2026-10-18 |
| D17 | (إجابة Q5) يُعتمد غياب 9 قوائم قديمة: Priority، وTEScope، وOverallStatus، وDelayParty، وIssueSource، وIssueCat، وFocusArea، وAvailability، وTrack. وتُعتمد القيم الجديدة في Rebuilt لخمس قوائم تغيّرت: IssueStatus، وTeamSpec، وProcScope، وUnit، وQCResult. | 2026-10-18 |
| D18 | المواصفة ليست ملزمة إذا وُجد اقتراح أفضل. عليّ أن أقترح الدمج والحذف والتعديلات الكبيرة بنفسي. لا يبدأ البناء إلا بعد الاتفاق على كل شيء. | 2026-10-18 |
| D19 | (P1) تُدمج Defects & NCR داخل Quality Inspections في سجل واحد. Record Type يكون QC أو Snag أو ITP أو NCR، وأعمدة NCR الخاصة تبقى فارغة في السجلات الأخرى. | 2026-10-18 |
| D20 | (P2) أعمدة Readiness & Handover تُقلَّص من 70 إلى نحو 30: يُحذف التكرار (ITP وChange Ticket)، وتنتقل الأعمدة المحسوبة إلى ورقة الحساب، ويُختصر تفصيل قائمة تحقق O&M. التفاصيل تُعرض عموداً عموداً عند الوصول إلى الورقة. | 2026-10-18 |
| D21 | (P3، مرفوض) الشبكة الكهربائية والألياف الضوئية تبقيان في ورقتين منفصلتين. | 2026-10-18 |
| D22 | (P4) Contractor Log تُقلَّص من 5 جداول إلى 3: Team Specs تُضم إلى Teams، وContract Scopes تُضم إلى Contracts. | 2026-10-18 |
| D23 | (P5) تُحذف ورقة Delivery Review، ومحتواها يصبح قسماً داخل Guide. | 2026-10-18 |
| D24 | (P6 وP7) Data Quality تبقي الفحوص التي تحمي الحسابات فقط، وأعمدة Change Control تُقلَّص. التفاصيل تُعرض عند الوصول إلى كل ورقة. | 2026-10-18 |
| D25 | (R1) جدول حدود SLA هو المصدر الوحيد للمدد. يُحذف tblBaselineLinks، وتضاف الروابط الثمانية التي ليس لها خطوة SLA إلى جدول الحدود كصفوف "رابط تخطيط". تبقى ورقتا SLA وBaseline منفصلتين. | 2026-10-18 |
| D26 | (Q9) PR-PO تضم Contractor Log والتكليفات. **الجدول 1 (الطلبات والتكليفات)، صف واحد لكل طلب:** #، وSite ID، وSite Name (رمادي)، وScope، وDelivery (Outsourced / In-House / TE Vendor)، وPR No.، وPR Date، وPO / WO No.، وPO / WO Date، وContractor، وTeam، وOrder Status، وRemark، وPR→PO (wd) (رمادي)، وCheck (رمادي). **الجدول 2 (الشركات):** Contractor، وCompany Type، وContract Ref، وContract Start، وContract End، وStatus، وContract Validity (رمادي)، وAssigned Sites (رمادي). **الجدول 3 (الفرق):** Team، وTeam Type، وContractor، وSpecialization (CW / TE / Fiber)، وStatus. **التبسيطات الثلاثة:** (1) عقد واحد لكل شركة؛ (2) فريق واحد لكل صف، بلا حجز ولا تاريخ للتغيير؛ (3) لا فحوص للإجازات والشهادات والسعة. **حذف:** ورقة Contractor Log، وجدول tblCWProcurement (R3)، وحقلا Covers Tower Erection / Covers Site Adaption، لأن Scope يغني عنهما. **الملف:** 23 ورقة. | 2026-10-18 |
| D27 | (X1) بيانات الـ Cutover مصدرها Master: Window Start/End (DD:DE)، وPost-Swap KPI Result (DL)، وتُحذف هذه الأعمدة من Change Control. تبقى في Change Control من بيانات النافذة Window Requested Date وWindow Approved Date فقط، لأن خطوة SLA S-2 تقرؤهما. تُحذف نحو 15 عموداً للتوثيق فقط: MOP Ref، وCAB، وNOC، وCustomer Approval، وService Impact، وAffected Cells، وRollback Criteria، وFallback Config، وWindow Owner، وActual Outage Start/End/Minutes، وPre/Post KPI Ref. تبقى Change Control سجلاً للتعليق والاستئناف والإلغاء والـ Rollback وتغييرات النطاق. | 2026-10-18 |
| D28 | (X2) Acquisition هي المصدر الوحيد للمرشح المعتمد: عمود Selected، ويضاف بجانبه عمود Selection Date. في RF & Design يصبح Approved Candidate رمادياً يُقرأ من Acquisition، ويُحذف Candidate Approval Date وCandidate Approved By. | 2026-10-18 |
| D29 | (Q12a) رأس العمود EZ في Master يُلوَّن رمادياً، لأنه محسوب. هو الاستثناء الوحيد من النقل الحرفي، ولا يتغير غيره في Master. | 2026-10-18 |
| D30 | (X3) في RF & Design: MW Far-end Site إدخال، وUplink Site رمادي يقرأ منه تلقائياً، وMaster L يقرأ Uplink Site كما هو. MW LOS Survey Date وLink Budget Date يبقيان إدخالاً في RF & Design. LOS Result في RF & Design رمادي يقرأ MW LOS Check للمرشح المختار من Acquisition. MW Uplink Site في As-Built رمادي يقرأ من RF & Design. | 2026-10-18 |
| D31 | (Q13) مواقع الفايبر (Core وMFN وFN) ليس لها Uplink ولا MW Far-end. يُكتب في MW Far-end Site القيمة N/A، فيصبح Uplink Site تلقائياً N/A، ولا تُفحص قاعدة تاريخ On-Air للـ Uplink. مواقع HUB وTerminal وحدها لها MW Far-end وUplink. في Data Quality يُعلَّم: (1) HUB أو Terminal بلا MW Far-end، أو قيمته N/A؛ (2) Core أو MFN أو FN مكتوب له MW Far-end. | 2026-10-18 |
| D32 | (Q14) شروط Site Release ثمانية: (1) Site ID فريد؛ (2) مرشح واحد Selected = Yes والاستحواذ مكتمل؛ (3) Contract Sign-off Date؛ (4) TSSR Approved Date؛ (5) LLD Approved Date؛ (6) تصريح الطيران المدني المعتمد إن طُلب؛ (7) لمواقع HUB وTerminal فقط: MW LOS Survey Date صالح وLOS = Pass للمرشح المختار؛ (8) لمواقع HUB وTerminal فقط: Link Budget Date صالح. تاريخ Site Release هو آخر تاريخ بين الشروط المطلوبة، بعد تحققها كلها. الشرطان 7 و8 يكونان N/A لمواقع Core وMFN وFN. | 2026-10-18 |
| D33 | (X4 + X5) تُحذف من Readiness & Handover أربعة حقول: Change Ticket ID، وITP Plan Ref، وITP Release Date، وITP Approved By. يُحسب Change Ready من Change Control، ويُحسب ITP Ready من Quality Inspections (كل نقاط الـ Hold للموقع مُفرج عنها). | 2026-10-18 |
| D34 | (X6 + X7) تُحذف كتلة RFI Ready كاملة من Readiness & Handover، وهي 12 عموداً: RFI Mode، وContract Review، وContract Ref، وPhysical Ready Date، وGrounding Accepted Date، وMaterial Ready Date، وInstallation Evidence Ref، وPermanent Power Accepted Date، وTransport Accepted Date، وControl Approved By، وControl Approval Date، وRFI Ready (calc). تُحذف معها قائمتا RFI Mode وContract Review، بموافقة صريحة منك، ويُحذف فحص RFI Ready من Data Quality. Site RFI (BZ) لا يتأثر. | 2026-10-18 |
| D35 | (Q17) **AcqStatus:** تبقى القائمة القديمة بقيمها الخمس (Pending / In Negotiation / Done / Cancelled / Terminated)، ويُحسب Acquisition Status تلقائياً بهذه الأولوية: Cancelled (إلغاء معتمد في Change Control)، ثم Terminated (Lease Termination Notice Date صالح حتى Report Date)، ثم Done (مرشح مختار + Contract Sign-off Date صالح)، ثم In Negotiation (Negotiation Start Date صالح)، وإلا Pending. **TxType:** تُحذف. **HSEType:** تُحذف نهائياً، ولا تُسجَّل حوادث HSE في هذا الملف، فلا تظهر مؤشرات HSE القديمة في الداشبورد. | 2026-10-18 |
| D36 | (Q18) **Has Expiry في Setting:** قيمتان فقط (Yes / No)، وهي خاصية ثابتة لنوع التصريح، يعبئها المالك ولا تُفترض. **عدم الانطباق يُسجَّل لكل موقع في Permits & HSE:** Status = N/A، مع N/A Reason وN/A Approved By، وتضاف N/A إلى قائمة PAStatus إن لم تكن فيها. **البوابة تعتبر التصريح مستوفى** في حالتين: (1) معتمد وساري في تاريخ البوابة؛ (2) N/A لهذا الموقع مع سبب ومعتمِد. الـ N/A بلا سبب أو بلا معتمِد غير مقبولة، وتُعلَّم في Data Quality. Has Expiry الفارغ يعني أن التصريح الذي ليس له تاريخ انتهاء غير ساري، ويُعلَّم في Data Quality. | 2026-10-18 |
| D37 | (Q19) جدول Scope Match بعمودين: Scope وRequired Specialization. يُحذف Site Condition وAlternative With Approval وKey (helper). القيم: CW، والشبكة الكهربائية، وCW Dismantle، وTower Erection، وSite Adaption = CW. TE Installation = TE. TE Dismantle = "TE \| CW"، ويُقبل أي من الفريقين بلا اعتماد. | 2026-10-18 |
| D38 | (Q20، جزئي) بداية الشبكة الكهربائية والألياف الضوئية هي تاريخ إصدار CW PR / WO، لا Site Release. يصبح الرابطان B02 وB03: CW PR / WO ← Grid power PR، وCW PR / WO ← Optical fiber Request. القاعدة نفسها تطبق على حالة Pending في الداشبورد: يصبح الشبكة الكهربائية وOptical fiber Pending من تاريخ CW PR / WO. للموقع الذي لا يشمل نطاقه CW تبقى البداية Site Release. المدد السبع لم تُحدَّد بعد. | 2026-10-18 |
| D39 | (Q20) المدد المعتمدة لروابط التخطيط السبع، بأيام العمل (Min – Max): B01 Site Release ← CW PR / WO: 0–1؛ B02 CW PR / WO ← Grid power PR: 0–1؛ B03 CW PR / WO ← Optical fiber Request: 0–1؛ B04 DN Approved ← TE Dispatch Complete: 0–1؛ B05 TE PAC ← KPI Acceptance: 1–5؛ B06 TE DLP End ← TE FAC: 3–10؛ B07 آخر FAC / HOTO ← Final Closure: 1–3. تُضاف إلى جدول حدود SLA كصفوف "رابط تخطيط". خط الأساس يستخدم Max، كباقي الروابط. | 2026-10-18 |
| D40 | (Q21، B08) حدود E2E ثابتة لكل المواقع: E2E-B1 من 11 إلى 23، وE2E-B2 من 22 إلى 38، وE2E-B3 من 38 إلى 62. لا يضاف حد B-5 (STA / ST) عند وجود تحليل، والموقع الذي فيه تحليل يعوّض داخل الخطوات الأخرى. | 2026-10-18 |
| D41 | (Q22، I01) ترتيب عرض مشكلات المواقع المفتوحة: حسب نوع الموقع (Core، ثم MFN، ثم FN، ثم HUB، ثم Terminal)، ثم الأقدم أولاً بأيام العمل من Issue Raised Date. هذا ترتيب عرض فقط، لا درجة خطورة. | 2026-10-18 |
| D42 | (Q23، R01) عند نقل Risk Register تُنقل قيم Risk Owner كما هي، ولا تُنقل قيم Action Owner فيبقى العمود فارغاً في الأخطار الـ 25. المالك يضيف الموظفين لاحقاً في Setting، ثم يختار Action Owner من القائمة. | 2026-10-18 |
| D43 | (Q24، A00) تُحذف خطوة SLA A-0 (Site Release ← RF Plan) من جدول حدود SLA ومن مصفوفة SLA، لأنها بلا مصدر بيانات. | 2026-10-18 |
| D44 | طريقة مراجعة المحتوى: لكل ورقة جدول بأعمدتها، ولكل عمود (1) هل هو مهم، (2) هل يرتبط بورقة أخرى أو بحساب، (3) الاقتراح: يبقى أو يُحذف. الأوراق المكونة من أقسام (مثل Dashboard) تُراجع جدولاً جدولاً، مع اقتراح ما يُحذف وما يبقى وما يتوسع. | 2026-10-18 |
| D45 | (Q25، الخيار أ) تصميم صفحات السجلات: الصف 1 للعدّ بـ SUBTOTAL(103) على أعمدة الجدول، والصف 2 لرؤوس جدول Excel مع الفلتر، والبيانات من الصف 3. الجدول يبدأ بصفوف فارغة قليلة ويتمدد تلقائياً، والمعادلة تُكتب مرة واحدة لكل عمود. الشكل (الألوان والخطوط والعرض ورؤوس المجموعات) يتبع الملف القديم. السبب: لا يمكن وضع صف بين رؤوس الجدول وبياناته. | 2026-10-18 |
| D46 | (Q26) RF & Design / tblRF: من 59 إلى 52 عموداً. يُحذف 7 فقط: W Coverage Objective، وAC RF Survey Plan Date، وAE RF Survey Report Ref، وAG وAH (D28)، وAW Busbar Height، وBG Numeric Check (تفحص Data Quality الأعمدة الرقمية مباشرة). يبقى الباقي ومنه أعمدة الطوبولوجيا AZ:BC (مهمة بقرارك). V Deviation from Nominal يصبح رمادياً محسوباً بالمتر من G/H وR/S. تُحذف قائمة Objective. قائمة ReviewStatus تبقى لأن AM TSSR Status باقٍ ويستخدمها. RF & Design هي سجل المواقع: أعمدة Master C:Q وS (وL من K) تُقرأ منها بمطابقة Site ID. | 2026-10-18 |
| D47 | (Q27) يُحذف جدول tblCWSurveyDetail (RF & Design BI:BO) كاملاً مع اسميه المعرّفين. SLA B-5 = Master AO → Master AR عند Analysis Type = STA أو ST؛ SLA B-6 يبدأ من Master AR إن وُجد تحليل وإلا من AO. قاعدة Reinforcement Clearance تُستبدل بتنبيه في Data Quality: Analysis Result = Reinforce مع بدء التنفيذ. Master لا يتغير. | 2026-10-18 |
| D48 | (Q28) Acquisition / tblCandidates: من 38 إلى 34 عموداً. يُحذف L Candidate Rank، وQ Rejection Reason، وAB Visit Restrictions / Access Notes، وAC Contract Copy، وAL Numeric Check. يُضاف Selection Date بعد Selected. يبقى Address وبيانات الاتصال (T:V). Acquisition Status يتبع D35 (Terminated من Lease Termination Notice Date)، وSite Handback Date لفحص DR072 فقط. | 2026-10-18 |
| D49 | (Q29) Permits & HSE: جدول واحد (tblPermits) بـ 22 عموداً. مشتركة: #، Site ID، Site Name (رمادي بمعادلة واحدة)، Type، Applied / Requested، Status، Valid From، Valid To، Validity (رمادي)، N/A Reason، N/A Approved By، Remark. لصفوف PTW فقط (تُظلَّل شرطياً في صفوف التصاريح): JSA TRA، Toolbox Talk، Work at Height، Lifting Plan، LOTO، Rescue Plan، Stop Work، Stop Lifted Date، HSE Valid Date (رمادي)، Stop End (helper). القوائم: تُضاف إلى PAType ثلاث قيم PTW - CW / PTW - TE / PTW - Dismantle (Has Expiry = Yes)، وتُحذف HSEWorkScope. تُدمج RefPermitsHSEPTWStatus في PAStatus (Applied / Approved / Rejected / N/A) وتُحذف. تُحذف RefPermitsHSECategory (لا ارتباط بعد حذف Category). حُذف: Category، Issued By، Reference No.، Days Remaining، Days to Approve، Contact / Visit Restrictions، Permit ID، Work Date، Team Cert Valid To، Approved By، Approval Date، Evidence Ref، Stop Lift Approval، HSE Control Status، RF Row و Has Expiry helpers. | 2026-10-18 |
| D50 | (Q30) الشبكة الكهربائية / tblPower: من 22 إلى 19 عموداً. يُحذف G Survey Requested، وS Notice to Installation (wd)، وV RF Row (helper). Site Name وRegion وStatus تُقرأ مباشرة بـ Site ID. Status: N/A إذا Master AC = N/A؛ Done إذا النطاق Yes وصف واحد للموقع وPower-On Date صالح؛ وإلا Pending. | 2026-10-18 |
| D51 | قاعدة دائمة لمراجعة كل ورقة: بعد اقتراح التقليص أعرض دائماً مقترحاً للدمج (أعمدة أو جداول متشابهة المعنى). يبقى المهم، ويُحذف الزائد والمكرر، ويُدمج ما يمكن دمجه. | 2026-10-18 |
| D52 | (Q31) الألياف الضوئية / tblFiber: من 17 إلى 13 عموداً. يُحذف H No. of Sites on Link، وM Request to Installation (wd) (مكرر لـ SLA C-4)، وP RF Row، وQ Numeric Check. العمود G يُسمّى بطلب المالك نقطة الربط (Uplink)، وهو إدخال نصي مستقل عن Uplink Site في RF & Design (مواقع الفايبر Uplink فيها N/A حسب D31)؛ يُعنون 'Fiber Uplink (Exchange / Post)' لتجنب الالتباس ما لم يعترض المالك. فحص Data Quality: Fiber Status = No Fiber أو Through MW Link مع Master AD = Yes. | 2026-10-18 |
| D53 | (Q32) Change Control / tblChanges: 15 عموداً: #، Change ID، Site ID، Site Name (رمادي)، Change Type، Change Scope، Field / Scope Item، Old Value، New Value، Reason / Remark (دمج)، Request Date، Approval، Approved By، Approval Date، Change Ticket ID. تُضاف القيمة Cutover Window إلى ChangeType: صفها يحمل طلب النافذة في Request Date واعتمادها في Approval Date؛ SLA S-2 وChange Ready (Readiness) يقرآن هذين التاريخين لصفوف هذا النوع. حُذف (فوق D27): Section، Requested By، Window Requested/Approved Date (دُمجا)، Closure Date، Evidence Ref، Network Approval Date، Network Control Status، RF Row وRollback Key helpers (Rollback يُحسب بـ COUNTIFS). KPIResult تبقى لـ Master. | 2026-10-18 |
| D54 | (Q33) Quality Inspections: جدول واحد tblInspections بـ 24 عموداً يضم QC / Snag / ITP / NCR: #، Record ID، Record Type، Site ID، Site Name (رمادي)، Stage، Activity، Point Type، Description، Severity، Team، Contractor (رمادي من Team عبر جدول الفرق في PR-PO)، Raised / Submitted Date، Target Date، Result، Closed / Released Date، Approved / Released By، Root Cause & Corrective Action، Linked Record ID، N/A Reason، N/A Approved By، Status (رمادي)، Blocking (رمادي: Hold غير مُفرج، أو NCR غير مغلق، أو Snag Major مفتوح)، Remark. يُحذف tblDefects. القوائم: تُضاف NCR إلى RecordType؛ Severity واحدة Critical / Major / Minor وتُحذف SnagSeverity؛ تُحذف RefDefectsNCRReinspectionResult وRefDefectsNCRLifecycleStatus. | 2026-10-18 |
| D55 | (Q34، الخيار ب) Readiness & Handover / tblReadiness: 22 عموداً: #، Site ID، Site Name (رمادي)، Open Controls (رمادي: نص الضوابط الناقصة، يدمج أعمدة Ready الإحدى عشرة)، Commissioning Power Safe Date، Uplink Ready Date، O&M Checklist (EHSCheck)، N/A Reason، N/A Approved By، O&M Accepted By، O&M Acceptance Date، Ops Acceptance Valid Date (رمادي ← Master EY)، Site Access & Keys Handover Date، HOTO Package Actual Date، HOTO Package Valid Date (رمادي ← Master EW)، Legacy Handover Date، Obligations Closure Date (← Master FK)، Closure Approved By، Closure Approval Date، Closure Ready (رمادي)، Final Closure (رمادي ← Master FM)، Control Status (رمادي). البنود الأربعة عشر لـ O&M تُكتب في Guide كقائمة تحقق. تُحذف قوائم RefReadinessHandover* الأربع عشرة للـ O&M وقائمة ObligationsStatus. | 2026-10-18 |
| D56 | (Q35) As-Built / tblAsBuilt: الشكل العريض يبقى، 67 عموداً. يُحذف Submitted with PAC (نسخة من Master BU)، وRF Row (helper)، وNumeric Check (helper). Site Name يُقرأ مباشرة. | 2026-10-18 |
| D57-a | تصحيح D57: لا يُنقل BOQ. ورقة BOQ القديمة = ما رُكّب فعلاً (As-Built)، وAs-Built تبقى ورقة مستقلة (D56). لا جدول احتياج يدوي في WH. | 2026-10-18 |
| D57 | (Q36) هيكل WH: المصفوفة القديمة. رأس بنود ثابت (Group، Item، Main Code، UoM، Tracking، Contract Qty، Progress Item Code، As-Built Item) وعمود لكل بند؛ ملخص المخزون صفوف أسفله بـ SUMIFS؛ جدول حركة واحد (صف لكل مستند، Type = PL / DN / RN / ADJ) يدمج Receipts وIssues & Returns؛ جدول احتياج (صف لكل موقع) يحل محل BOQ وAllocations ومنه Dispatch Complete Date. رؤوس جداول البنود نصوص ثابتة، وفحص في Data Quality لمطابقتها للكتالوج. مراجعة الأعمدة تأتي بعد W01. | 2026-10-18 |
| D58 | (W01) احتياج المعدات يُحسب من التصميم لكل موقع، لا بأرقام ثابتة: Sector = عدد Sectors في RF & Design (قد يكون 0 لمواقع FN / MFN حسب التصميم)، ونوعه Cambium أو Intracom حسب الإقليم من جدول جديد في Setting (Region ← WL Vendor)؛ MW = عدد أنصاف الوصلات المنتهية عند الموقع = (1 إذا MW Far-end Site للموقع ليس فارغاً ولا N/A) + عدد المواقع التي MW Far-end Site لها = هذا الموقع؛ كل نصف = Radio + Antenna؛ ينطبق على كل الأنواع (FN / MFN / HUB قد تكون Far-end لأكثر من موقع)؛ LPU Kit = 2؛ Router = 1؛ Cabinet = 1؛ Battery = 2. Dashboard · Complete Units: لكل وحدة Available (WH) وNeed (مجموع احتياج المواقع غير المصروف لها) وShortfall، وCambium وIntracom منفصلان؛ يُحذف Sites Coverable. | 2026-10-18 |
| D59 | (Q37) TE Dispatch Complete Date للموقع = تاريخ آخر DN جعل المصروف للموقع (DN ناقص RN) يغطي كامل احتياجه المحسوب من التصميم (D58): القطاعات من نوع منطقته، قطع MW، LPU، Router، Cabinet، Battery. تستخدمه SLA D-5 ورابط B04. | 2026-10-18 |
| D60 | (Q38-أ) رأس بنود WH بالترتيب: Group، Item Name، Manufacturer (جديد)، Item Code، UoM، Tracking، Contract Qty، Progress Item Code، As-Built Item، Need Unit (جديد، D58). قيمة PAS في قائمة Group (ItemCat) تُعاد تسميتها إلى Accessories. لا تُنقل أعمدة كتالوج Rebuilt الإضافية. | 2026-10-18 |
| D61 | (Q39) ملخص WH بـ 10 صفوف: Received، Delivered %، Issued، Returned Good (دمج Recovered Good)، Faulty / Damaged (دمج Recovered Faulty)، On Hand، Reserved، Available، Need، Shortfall؛ يُحذف Flag ويُستبدل بتنسيق شرطي. جدول الحركة 11 عموداً قبل البنود: #، Type، Doc No.، Date، Site ID، Site Name (رمادي)، Status، Condition، Reason (يبقى بطلب المالك مع قائمة ReturnReason)، Remark، Check (رمادي). يُحذف Contractor وSupplier / Shipment وApproved Date وSite Receipt Date وMovement ID والمساعدات. | 2026-10-18 |
| D62 | (Q40) WH Serials: 15 عموداً + مساعد واحد (Installed Key). إدخال: Serial No.، Item Name (قائمة من رأس WH، Tracking = Serial)، PL / Invoice No.، Pack / Box No.، DN No.، RN No. رمادي: #، Item Code، Site ID (من DN)، Site Name، Dispatch Date (من DN)، Return Condition (من RN)، Status، Installed (TE Completion Date من Master CU)، Check (يدمج Dispatch Check). يُحذف Item ID، Installed Date، Removed Date، Installed Evidence Ref، و8 مساعدات. صندوق البحث يبقى. | 2026-10-18 |
| D63 | (Q41، الخيار أ) Baseline: جدولان فقط. Proposal (رمادي، يُحسب داخل Baseline: Site ID + 9 تواريخ مقترحة + Baseline Status). Approved (يحتفظ بتاريخ النسخ، صف لكل موقع لكل نسخة): Site ID، Site Name (رمادي)، 9 تواريخ تُلصق قيماً، Version، Approval Date، Current (رمادي: النسخة الأحدث للموقع حسب Approval Date). يُحذف tblBaselineVersions (وApproved By / Reason؛ سبب إعادة التخطيط يُسجل في Change Control بنوع Baseline Re-plan). Master يقرأ صف Current. الاعتماد خطوة نسخ ولصق قيم يدوية، تُشرح في Guide. | 2026-10-18 |
| D64 | (Q42) SLA: يُحذف tblSLALimits. Min وMax تُكتب مباشرة في صفي الرأس فوق كل خطوة (تصميم القديم) وهي المصدر الوحيد للمدد (يعدّل D25)؛ إحصاءات Count / Avg / Within Max % / Over Max مرة واحدة في الرأس. روابط التخطيط B01–B07 (D39) جدول صغير في Baseline. A-0 تُحذف (D43)؛ 44 خطوة × كتلتان (COMPLETED / OPEN) + #، Site ID، Region. المصادر: B-5/B-6 (D47)، S-2 (D53)، S-3/S-4 (D27)، D-5 (D59). | 2026-10-18 |
| D65 | (Q43/Q44) Project Status: التصميم القديم لـ Project Progress حرفياً (عنوان + 5 أسطر نصية) + محددا Phase/Batch؛ صف النتيجة Actual / Planned / SPI / Plan Coverage / Phase Contract Scope / Total Contract (النطاق من tblProjectScope في Setting) + صف فحص النطاق؛ ملخص حسب النشاط بالأعمدة القديمة + SPI + صف فحص الأوزان؛ تفصيل حسب البند بالأعمدة الـ13 القديمة + Status؛ سجل Manual Deliverables بالأعمدة القديمة + Acceptance Ref. يُحذف tblSupplyPlan (يُضاف صف Planned Delivery Date لرأس WH؛ Supply Applicable = Contract Qty في WH). لا S-Curve ولا SITE HELPER. كل الأوزان يدوية قابلة للتعديل؛ Done/Applicable تُقرأ تلقائياً. قاعدة الوزن 0: يُستبعد من الحساب والاكتمال ويظهر "Not weighted" (Billing يبقى بوزن 0). 1.4 LLD بند لكل موقع من LLD Approved Date في RF & Design مخطط مقابل Planned Site Release (يُحذف من قائمة السجل). C7 Testing & Acceptance: EIR 20، PAT 20، SSV 10 (Master DS)، As-Built 10، TE PAC 20، KPI Acceptance 10 (Master ER)، NMS 10. C8 Training & Handover: Vendor training 50، O&M Handover (HOTO) 50 (Master EY). أوزان الأنشطة كما هي 12/8/5/25/20/12/13/5. نطاق القياس ينتهي عند HOTO؛ FAC والإغلاق غير مقاسين. 2.1 = Selection Date في Acquisition؛ 2.3 = Permits Access - CW. | 2026-10-18 |
| D66 | (Q45، جزئي) Dashboard: Final Closure يبقى في كل مكان عدا Project Status (Baseline 9 تواريخ، وB06/B07 باقيان). جدول المعالم 10 صفوف × 9 أعمدة (يُحذف Plan Coverage). المحددات Phase / Batch / Scenario + Report Date في رأس الورقة. Registers Overview يُسمى Exceptions & Alerts ويعرض الاستثناءات فقط. تُحذف بنود Teams over capacity / on leave / utilization، وTSSR first-time / revisions، وDispatched DN not signed. يُحذف Approved Delay Days by Party وقسم HSE. Project Checkpoint يبقى واضحاً بصفي Done وPending ويغطي كل النطاق. كل جدول يتوسع ليغطي النطاق كاملاً حسب وظيفته. | 2026-10-18 |
| D67 | (Q46/Q47) Dashboard النهائي 6 جداول: (1) Milestone Delivery، (2) Overall Progress by Region (كتلتا CW 7 معالم وTE 6 معالم)، (3) Project Checkpoint (CW 17 خطوة، TE 22، Post-HOTO 3)، (4) Exceptions & Alerts (يضم On Hold / Cancelled، ومشاكل المواقع المفتوحة / المتقادمة؛ بند Teams with expired certificates يُحذف تطبيقاً لـ D26)، (5) WH · Complete Units، (6) Swap & Relocation. تُحذف: Overall Status، وCurrent Site Issues + Issue Owner، وArea of Focus، وOn-Air by Region (مدمج في 2)، وCategory counts، وData Health (سطر واحد في Exceptions). نمط موحد: Scope ثم Done ثم Pending (جاء دوره، يشمل تحت التنفيذ) ثم Not Due ثم % Done ثم أعمدة المشاكل؛ فحص Scope = Done + Pending + Not Due في كل جدول. Exceptions: Area · Indicator · Base · Count · % of Base. WH: Need (Scope) · Dispatched · Remaining Need · Available · Shortfall. Milestone: + Overdue Open · Achieved Late · Avg Delay · Baseline Missing. Swap: + First-time Success · Rollbacks · Window over Max · CW / TE Dismantle overdue · Post-Swap KPI degraded. المحددات تحدد Scope لكل الجداول عدا Exceptions. | 2026-10-18 |
| D68 | (Q48/Q49) Data Quality: 27 فحصاً فقط (من 178)، بشكل القديم: Check ID · Area · Check · Sheet · Rows · Severity · How to fix + ملخص عدد الفحوص ذات النتائج (يقرؤه Dashboard). المعيار: يبقى الفحص فقط إذا كان خطؤه يُفسد رقماً محسوباً ولا يكشفه الحساب. دمجات: فحوص التسلسل ← مدة SLA سالبة (DR023، مع تلوين الخطوة في SLA؛ عند البناء يُتحقق أن كل زوج مفحوص خطوة SLA، وما لا يُغطى يُعرض قبل حذفه)؛ مخالفات البوابات ← Actual date بلا Milestone (DR172)؛ قواعد صفوف WH / Serials / PR-PO / العقود / الفرق ← أعمدة Check في السجلات وتُعدّ في سطر واحد لكل سجل. القائمة: (1) Site ID مكرر، (2) غير موجود في Master، (3) بلا صف RF، (4) Uplink / MW Far-end غير صالح، (5) أكثر من مرشح مختار، (6) حقل إلزامي / نطاق فارغ (Site ID، Name، Region، Site Type، Project Phase، Delivery Batch، Delivery Scenario، AA:AF، CW Delivery Model)، (7) تعارض نطاق الشبكة الكهربائية / الألياف الضوئية / Fiber مع AD، (8) MW scope مجهول بعد TE، (9) Cluster ID مفقود أو KPI متعارض، (10) SLA سالب، (11) Actual بلا Milestone، (12) معلم بعد فجوة، (13) Overall Status لا يطابق، (14) نشط بلا Baseline، (15) Baseline غير متسق، (16) نوع تصريح بلا Has Expiry، (17) N/A بلا سبب / معتمِد، (18) حركة WH فاشلة، (19) Available سالب، (20) Serial فاشل، (21) PR-PO فاشل، (22) PAC مع Snag رئيسي / غير مصنف، (23) ضابط Swap / Relocation ناقص، (24) مشكلة موقع ناقصة، (25) تعارض Risk Register، (26) قيم خارج القوائم، (27) إقليم بلا WL Vendor. DR041 يؤجل إلى Progress & Plan. | 2026-10-18 |
| D69 | (Q50، الخيار أ) Progress & Plan: صفحة يومية تُكتب فوق نفسها، بلا نسخة تاريخية. جدولان × 10 صفوف: Daily Progress وTomorrow Plan. فوق كل جدول صف مستقل (خارج الجدول) فيه عنوان الجدول وبجانبه التاريخ بدالة: Daily = TODAY()، Tomorrow = WORKDAY.INTL(TODAY(),1,7,Holidays). الإدخال: Site ID، SOW (CW / TE)، Planned Work، Actual Work / Remark، Reason. رمادي: Tower Owner، Owner ID، Latitude، Longitude، Region، Site Type (Master M، C، H، I، E، J)، Vendor / Contractor (AJ لـ CW، CD لـ TE)، AAT SE (AM لـ CW، CF لـ TE)، وفي Tomorrow Plan: Access Valid (تصريح Access ساري لهذا الـ SOW في تاريخ الغد من Permits & HSE). يُحذف DR041. لا Clock-in ولا إحداثيات حضور ولا ساعات ولا Team ولا EHS Check. TODAY() هي الدالة المتطايرة الوحيدة المسموحة (خلايا قليلة). | 2026-10-18 |
| D70 | (Q51) Risk Register: تصميم القديم، 18 عموداً بتخطيط D45: Risk ID، Risk Statement، Category، Scope، Affected Sites (يبقى ويُنقل)، Probability، Impact، Risk Score (رمادي)، Risk Level (رمادي)، Response، Mitigation Action، Risk Owner، Action Owner (فارغ، D42)، Target Date، Status، Trend، Last Review Date، Next Review Date. يُحذف Review Overdue ويحل محله تلوين Next Review Date بالأحمر إذا < Report Date والحالة ليست Closed. Status = Open / Monitoring / Closed / Materialized (D73). Risk Level يُلوَّن بتنسيق شرطي كالقديم: Critical خلفية FFC7CE وخط 9C0006، High خلفية FFF2CC وخط 7F6000. | 2026-10-18 |
| D71 | (Q52) Guide: خمسة أقسام على أساس Read Me القديم: (1) فهرس الأوراق (Sheet · Purpose · What you enter، في مجموعات Control / Registers / Reference)، (2) تعريف المعالم العشرة (Milestone · Stage · Defining Column · Achievement Criterion · Evidence · Owner)، (3) الإجراءات (اعتماد Baseline بلصق القيم، إضافة قيم القوائم، Report Date، التوسع فوق 500)، (4) قائمة تحقق O&M الأربعة عشر (D55)، (5) اختبار قبول Excel (X01). يُحذف جدول Operating rules في Rebuilt وبنود قرارات Delivery Review المحسومة. | 2026-10-18 |
| D72 | (Q53) Site Calc: 10 أعمدة × 500 صف، رمادية كلها، في آخر الملف، محمية بلا كلمة مرور: Site ID، In Selection، CW Applies، TE Applies، RFI Applies، LLD Approved Date، Cambium Sector Need، Intracom Sector Need، MW Half-link Need، TE Dispatch Complete Date (معادلة واحدة تقارن كل الوحدات). احتياج Router / Cabinet / Battery / LPU ثابت × عدد مواقع TE. جدول WH · Complete Units في Dashboard يبقى لكن على مستوى المشروع كله ولا يتبع المحددات (يعدّل D67). أي عمود إضافي يظهر عند البناء يُعرض قبل إضافته. | 2026-10-18 |
| D73 | (Q54) Setting: تصميم القديم (أقسام متجاورة: Parameters، Holidays، Staff، ثم القوائم عموداً لكل قائمة)، وكل قائمة جدول Excel صغير. Parameters تسعة: Report Date، CW DLP 90 يوماً، TE DLP 12 شهراً، DateMin 2020-01-01، DateMax 2035-12-31، Expiring 30 يوماً، حدود الخطر 15 / 10 / 5. يُحذف: حدود الإحداثيات الأربعة، tblWeek (الجمعة والسبت ثابتان)، أعمدة Staff المساعدة، وقوائم Objective، وقوائم HSE الثلاث، وقوائم Defects / NCR القديمة، وقوائم Readiness الخمس عشرة، وRowType، وAsgStatus، وEndDateBasis، وMatchCondition. تعديلات: MilestoneOrder = المعالم العشرة الجديدة؛ ProjectStatusCode بلا LLD؛ PAType + PTW - CW / TE / Dismantle؛ ChangeType + Cutover Window؛ RecordType + NCR؛ Severity = Critical / Major / Minor؛ ItemCat: PAS ← Accessories؛ UoM = pcs / m / set مع Whole Number (تُحذف Reel 500 m وRoll 50 m)؛ RiskStatus = Open / Monitoring / Closed / Materialized. جديد: Region ← WL Vendor؛ tblProjectScope يبقى. | 2026-10-18 |
| D74 | (Q7، نهائي) ترتيب الأوراق (23 ورقة): Guide، Master، Dashboard، Project Status، Progress & Plan، RF & Design، Acquisition، PR-PO، الشبكة الكهربائية، الألياف الضوئية، As-Built، WH، WH Serials، Risk Register، Permits & HSE، Data Quality، Quality Inspections، Change Control، Readiness & Handover، SLA، Baseline، Setting، Site Calc. بلا تلوين للتبويبات. التنفيذ دفعة واحدة: ملف كامل لـ Excel 365 قابل للحفظ XLSB، دوال خفيفة غير متطايرة (عدا TODAY في Progress & Plan)، أقل حجم ممكن، الالتزام بالخط والألوان والتنسيق، وعمود الترقيم أول الجداول، وصف SUBTOTAL والفلتر. | 2026-10-18 |
| D12 | التصميم القديم لورقتي Dashboard وProject Progress يُحتفظ به، وربما أيضاً لـ SLA وSetting وغيرهما. ما يبقى من المحتوى وما يُحذف يُناقش ورقة ورقة. | 2026-10-18 |

## أسئلة مفتوحة
| # | السؤال | الحالة |
|---|---|---|

## حقائق مُتحقق منها
- Master في Rebuilt: 69 رأساً رمادياً، وكلها أعمدة محسوبة. 116 عموداً إدخال، ولا رأس رمادي فيها. الاستثناء الوحيد EZ، فهو محسوب ورأسه بلون الإدخال. المجموع 70 عموداً محسوباً، لا 71 كما ذكرت سابقاً.

## إدخال مكرر: المعلومة نفسها تُدخل في ورقتين (يناقش بعد Q8، بنداً بنداً)
| # | المعلومة | المكانان | المصدر الواحد المقترح |
|---|---|---|---|
| X1 | Window Start / Window End | Master DD:DE + Change Control | Master، وتُقرأ في Change Control تلقائياً |
| X2 | المرشح المعتمد | RF & Design (Approved Candidate، وتاريخ الاعتماد، والمعتمِد) + Acquisition (Selected) | Acquisition |
| X3 | MW LOS | RF & Design (LOS Survey Date، وLOS Result) + Acquisition (MW LOS Check لكل مرشح) | يحتاج قرارك |
| X4 | Change Ticket ID | Change Control + Readiness & Handover | Change Control |
| X5 | ITP (Plan Ref، وRelease) | Quality Inspections + Readiness & Handover | Quality Inspections |
| X6 | Contract Ref لعقد الموقع | Readiness & Handover + Acquisition (Contract No.) | Acquisition (يحتاج تأكيد المعنى) |
| X7 | مدخلات RFI Ready (نحو 10 أعمدة) | Readiness & Handover، ولا يقرؤها إلا فحص في Data Quality | حذف، أو قرارك |
| مؤجل | AcqStatus وHSEType وTxType: تُحسم عند الوصول إلى أوراق Acquisition وPermits & HSE وRF & Design. حتى ذلك الحين لا تُحذف. | مؤجل |

## ملاحظات للمراحل القادمة
- Dashboard وProject Progress: التصميم القديم يبقى. وربما يبقى أيضاً في SLA وSetting وغيرهما. محتوى كل ورقة (ما يبقى وما يُحذف) يُناقش عند الوصول إليها، مع اقتراحاتي.

## جولة التحسين (بعد اختبار Excel 365)

- **D75 السعة:** تتسع أوراق Master وSite Calc وBaseline وSLA لـ 500 موقع (عُدّلت من 1000 بطلبك). العدد ثابت واحد اسمه `NSITES` في `pmis/tools/workbook-generator/common.py`. السجلات جداول Excel تكبر وحدها.
- **D76 المعادلات المشتركة:** المعادلة التي تشير إلى ورقة أخرى لا تُخزَّن معادلة مشتركة أبداً، لأن Excel يحذف هذا النوع عند الفتح ويعرض رسالة الإصلاح. أُلغيت إعادة الكتابة بالصيغة `INDEX(name,ROW()-k)`، لأنها جعلت Excel 365 ينهار عند الفتح.
- **D77 الأعمدة المرآة وأعمدة البحث المساعدة (أُلغيت):** جُرّبت أعمدة مرآة مخفية لقراءة الأوراق الأخرى صفاً صفاً، وأعمدة مساعدة لحساب `MATCH` مرة واحدة. أنهى Excel 365 نفسه عند فتح كل ملف فيه الأعمدة المرآة، وفتح بلا مشكلة النسخ التي لا تحتويها. لم يُحدد السبب الدقيق، فأُلغي البندان ولم يبقَ منهما شيء في الملف.
- **D79 تنظيف الملف (في `postprocess.py`):**
  - دمج قواعد التحقق من البيانات المتطابقة.
  - دمج قواعد التنسيق الشرطي المتكافئة.
  - حذف الأسماء المعرّفة التي لا يستعملها شيء.
- **D80 الدوال:** لم تُستعمل `LET`، لأن LibreOffice 24.2، وهو أداة الاختبار الوحيدة المتاحة هنا، لا يحسبها. لم تُضف أي دالة متقلبة، وتبقى `TODAY()` في ورقة Progress & Plan فقط.

## تعديلات ملف الماستر المحدث

- **D81 صف SUBTOTAL والفلترة:** في Master وSLA وSite Calc وBaseline (Proposal) يقع صف SUBTOTAL بين صفوف العناوين وأول صف بيانات، والفلترة عليه وليس على العناوين. لم يعد Baseline Proposal جدول Excel. صار نطاقاً عادياً عليه فلتر، لأن فلتر الجدول لا يكون إلا في صف عناوينه. أما السجلات فتبقى جداول، ويبقى صف SUBTOTAL فوق العناوين والفلتر في عناوين الجدول.
- **D82 عمود الترقيم:** أُضيف العمود `#` في A إلى Site Calc وBaseline. انتقلت بقية الأعمدة عموداً واحداً إلى اليمين، وعُدّلت كل المراجع إليها. القيم المحسوبة لم تتغير، وقد قورنت خلية خلية.
- **D83 Progress & Plan:** يُعتمد التخطيط الذي وضعته في الملف المحدث. صف العنوان مدمج في A:B، والتاريخ في C، والعناوين في الصف التالي مباشرة، ولا يوجد صف SUBTOTAL. يقع Tomorrow Plan في الصف 14. صُحّح الترقيم، وصُحّح الاسمان TodayDate وTomorrowDate.
- **D84 WH Serials:** يقع SUBTOTAL في الصف 4، والعناوين في الصف 5، والبيانات في الصفوف 6–25، وصُحّح الترقيم.
- **D85 عرض الأعمدة ودمج العناوين:** نُقلت التعديلات التي أجريتها يدوياً إلى `pmis/tools/workbook-generator/layout.py`، فتبقى بعد كل إعادة بناء.
- **D86 التجميد:** أُعيد التجميد الأصلي في كل الأوراق. في Progress & Plan وWH Serials يتبع التجميد الصفوف المحذوفة.

## الألوان (ملف الماستر المحدث الثاني)

- **D87 لوحة الألوان:** صار ثيم الملف هو ثيم Office 2013 من الملف القديم. ولكل لون في الخطوط والتعبئة والحدود والتنسيق الشرطي يُختار أقرب لون من لوحة Excel: 60 درجة من ألوان الثيم، و10 ألوان قياسية. يُكتب اللون مرجعاً إلى الثيم، فيظهر محدداً في قائمة الألوان. يتم ذلك في `postprocess.py`.
- **D88 تعديلات يدوية:** حُذف القسم 5 من Guide (EXCEL ACCEPTANCE TEST). نُقل عرض أعمدة وارتفاع صفوف عدّلته إلى `layout.py`، وأُبقي التجميد الأصلي.

## المصدر الوحيد للقرارات (من 2026-11-27)
هذا الملف هو المصدر الوحيد لقرارات الخطة. أي اتفاق جديد يُسجَّل هنا بتاريخه، وآخر حالة فقط، وتُذكر النسخة الملغاة في سطر واحد. ملفات `docs/plans/` تشرح التنفيذ ولا تحمل قراراً بلا رقم هنا. الترقيم يستأنف من D75، ولا يُعاد استخدام أي رقم. D1 إلى D74 أعلاه تبقى كما هي دون تعديل.

### قواعد العمل المتفق عليها
| # | القاعدة | التاريخ |
|---|---|---|
| D123 | رسالة واحدة في كل مرة: لا تُرسل للمالك أسئلة أو نقاطاً متعددة في رسالة واحدة. | 2026-11-27 |
| D124 | تحقق من النظام قبل السؤال: ما يمكن معرفته من الكود أو الريبو أو الاختبارات لا يُسأل عنه المالك. | 2026-11-27 |
| D125 | ما اتُّفق عليه يُفتح له PR مسودة فوراً، ولا ينتظر مجموعة أخرى من القرارات. | 2026-11-27 |
| D126 | كل اتفاق يُسجل في هذا الملف بنفس يوم الاتفاق (انظر الفقرة أعلاه). | 2026-11-27 |

### مطابقة أرقام الكوميتات القديمة مع الأرقام الجديدة
أرقام D في رسائل الكوميتات وأوصاف الـPRs لجلسات 11-25 إلى 11-27 تصادمت مع D1..D74 في هذا الملف. التاريخ لا يُعاد كتابته: الكوميتات تبقى كما كُتبت، وهذا الجدول يقول أي قرار تقصد.

| الرقم في الكوميتات | معناه في الكوميتات | الرقم القديم في هذا الملف (إكسل) | الرقم الجديد |
|---|---|---|---|
| D49 | قفل التسلسل للورك فلو كله | D49 = Permits & HSE | D109 |
| D51 | كود الدور في المستخدمين والأدوار | D51 = قاعدة مراجعة كل ورقة | D83 |
| D53c | الجيت يأخذ تاريخ المايلستون | D53 = Change Control | D93 |
| D57 | المركز المالي والعهد المالية | D57 = هيكل WH | D98 |
| D60 | روابط السجلات وكتالوج الروابط | D60 = رأس بنود WH | D101 |
| D62 | الأداء واختبار الحمل والاستعادة | D62 = WH Serials | D120 |

### قرارات 2026-11-25 إلى 2026-11-27 (آخر حالة)
الحالة كما في تدقيق الريبو يوم 2026-11-27 الساعة 20:23. «مفتوح» تعني PR مفتوح لم يُدمج بعد.

| # | القرار | التاريخ | الحالة |
|---|---|---|---|
| D75 | النظام يتحكم في القالب لا العكس. القوالب تتولد من آخر سجلات النظام، وتُحذف أسماء القوالب القديمة، وهناك ماستر وقوالب فرعية. | 2026-11-25 | منفذ (#214) |
| D76 | حذف ملف الإكسل من الريبو. النظام هو المرجع. | 2026-11-26 | منفذ (#258، #259) |
| D77 | إدارة الأعمدة من الإعدادات لكل جداول المشروع: إضافة، إخفاء مع حفظ القيم، إعادة تسمية، إزاحة. | 2026-11-25 | #214 منفذ، وسلسلة P مفتوحة (#433 وغيرها) |
| D78 | التعديل المباشر في الجداول والإعدادات مع تنبيه حفظ. القلم والتعديل المباشر معاً. | 2026-11-25، حُدّث 11-26 | منفذ |
| D79 | إخفاء العمود بزر واضح ولكل قائمة على حدة. | 2026-11-26 | منفذ. عزل الأعمدة لكل قائمة على حدة اعتُمد 2026-11-27 20:34 |
| D80 | القائمة الجانبية: إخفاء وتثبيت تلقائي، قوائم أب وابن عند التمرير، مفضلة، شارات وأرقام. | 2026-11-25 | منفذ (flyout، #339). الإخفاء التلقائي اعتُمد 2026-11-27 20:33 (#468) |
| D81 | تغيير اسم المنتج إلى Workspace وحذف الاسم القديم من الواجهة. | 2026-11-25 | منفذ (#217) |
| D82 | Site 360 يصبح Site Master (سجل المواقع). الرئيسية بلا عرض، الموقع 360° هو الكامل ورمز الدرجة، مفتوحة افتراضياً. النسخة الأولى (استبدال الاسم فقط) ملغاة. | 2026-11-25، حُدّث 11-27 | منفذ. «الرئيسية لا تعرض شيئاً» بحاجة لتأكيد |
| D83 | Users & Roles تعديل كامل: الكود والوصف والصلاحيات. | 2026-11-25، حُدّث 11-27 | منفذ (#436) |
| D84 | المخازن قابلة للتعديل. الصنف بلا بيانات يُحذف أو يُوقف (الخياران). | 2026-11-25 | منفذ |
| D85 | صفحة دخول احترافية مع تذكرني واستعادة كلمة المرور بالإيميل وإعدادات لها وحركة. الإرسال الفعلي للإيميل مؤجل لحين موافقة المالك على السيرفر. | 2026-11-26 | منفذ (#218، #270). الإرسال مؤجل |
| D86 | الداشبورد ثلاثة أجزاء PMO وCW وTE. الإدارة العليا قراءة فقط: داشبورد فقط بلا Inbox. | 2026-11-26 | منفذ |
| D87 | رابط مشاركة للداشبورد: لا يفتح إلا بتسجيل الدخول، قراءة فقط، قابل للإلغاء. اعتُمد من جديد 2026-11-27 20:31. | 2026-11-26، اعتُمد 11-27 | غير منفذ. يُبنى مع التحقق من قفل المشاركة |
| D88 | خريطة المواقع بنبض وأخضر ثابت عند On-Air مع فلاتر. | 2026-11-26 | الخريطة منفذة، والمرحلة 2 مفتوحة (#434) |
| D89 | حزمة تحسينات الداشبورد في PR واحد مع مقارنة بمنصات إدارة المشاريع. | 2026-11-26 | منفذ (#221، بطاقات 1-19) |
| D90 | جدول الأوزان الشجري تحت كروت النسب (انظر الفقرة أدناه). يلغي الإصدار v2. | 2026-11-26، أُعيد تأكيده 11-27 | غير منفذ. #461 قيد العمل: الجدول A1..A8 بنوده مخفية وقابلة للفتح |
| D91 | أوزان المشروع: المرحلة بلا وزن ولا مدة (عناوين فقط). الوزن على التاسكات. الأعمال المنفصلة فيزيائياً (البرج وAC وDC) بنود مستقلة. الفلاتر تقرأ تلقائياً. أتمتة كل ما يمكن. اقتراح دمج بنود ملغى (رُفض). | 2026-11-27 | #458 مفتوح. قرار B9 معلق |
| D92 | أسماء البنود العربية (انظر قاعدة الأسماء أدناه). | 2026-11-27 | ينتظر قرارات المالك الأربعة ثم التنفيذ |
| D93 | المايلستون: RFI تلقائي لا يدوي، وتاريخه تاريخ آخر مهمة. الجيت يأخذ تاريخ المايلستون (انظر قاعدة MS4 أدناه). | 2026-11-27 | منفذ ومتحقق منه |
| D94 | SLA: التاسك الجديد يأخذ SLA تلقائياً ويظهر في صفحته. تعديل الوزن وSLA من الإعدادات. تحذير إن لم تكتمل الأوزان 100%. | 2026-11-26 | تحقق 100% منفذ. الجزء التلقائي ضمن #458 |
| D95 | إعادة هيكلة المشتريات: طلب ثم نوع من قوائم رئيسية فقط بلا فرعية (سيفل، TE، باور، فايبر مع dismantle). جهتا الكهرباء والفايبر تقرآن من المشتريات بالموقع. عمود المقاول بعد PR/PO. سجل الفايبر يبقى ببياناته. ملغى: عمود موافقة كخطوة إغلاق، وقوائم فرعية. | 2026-11-26 | منفذ (#246، #248، #249، #257، #283، #303) |
| D96 | سجل مقاولين بالاسم والسكوب والرخصة، وتقييم مقاولين محسوب. | 2026-11-26 | منفذ (#247، #248، #292) |
| D97 | سجل مشاكل موحد (لا فصل تلقائي ويدوي). الأسباب قابلة للتعديل من الإعدادات. «uplink site not ready» سبب. ينعكس في الداشبورد. التصنيف حسب مكان التوقف وآخر مهمة مفتوحة. | 2026-11-26 | منفذ (#243، #278، #332). قائمة الأسباب قابلة للتعديل من الإعدادات: اعتُمد 2026-11-27 20:35 |
| D98 | المالي = العهد المالية فقط، بصلاحيات (المالي ومدير المشروع). ملغى: إدراج المقاولين والفواتير. | 2026-11-26 | #266 منفذ، والمركز المالي #405 مفتوح |
| D99 | سجل حوادث السلامة وشبه الحوادث والسرقات سجل واحد. | 2026-11-26 | منفذ (#263) |
| D100 | دفتر جهات اتصال مرتبط بالسجلات (الأكسيس يطلب من عدة جهات). | 2026-11-26 | غير منفذ. بحاجة لتأكيد |
| D101 | مراجعة روابط كل السجلات وكتالوج رابط موحد وتنبيه. | 2026-11-26، حُدّث 11-27 | relations-map محدث. #359 و#430 و#437 مفتوحة |
| D102 | لوحة تخطيط موحدة مركزية. | 2026-11-27 | #222 منفذ. بحاجة لتأكيد أنها اللوحة المقصودة |
| D103 | معرض واستوديو موحد للصور (QC والسناقات) بإعدادات وروابط. | 2026-11-27 | #362 منفذ (API). #364 مفتوح (مرحلتان من أربع) |
| D104 | مركز مستندات موحد (تنزيل، توقيع، ختم، رفع) ونوع المستند قابل للتغيير من الإعدادات. | 2026-11-27 | مكتبة جزئية. #431 مفتوح. بحاجة لتأكيد الاكتمال |
| D105 | Data Hub مركز البيانات: إعادة هيكلة Data Entry (قوالب كروت وصفوف، مسميات منسدلة، أنواع عرض). الاسم معتمد. | 2026-11-27 | #346 منفذ. #460 مفتوح |
| D106 | تعديل الهيكلية بالطريقتين: من النظام أو بإكسل (تنزيل الحالية أو ملف فاضٍ مهيكل ثم إعادة الرفع). | 2026-11-27 | #214 منفذ. #456 و#457 (سياسة الرفع) مفتوحة |
| D107 | حذف البيانات: reset بموافقة عدد مستخدمين، وحذف جزئي (منطقة، دفعة، فترة)، وأرشفة قبل الحذف، وفترة انتظار، وخيارات توقيت (فوري، ساعة، 24 ساعة). | 2026-11-27 | #345 (P1) منفذ. #427 (P2) و#454 (P6) مفتوحان |
| D108 | تنبيه الخروج بلا حفظ في كل مكان بما فيه الإعدادات. | 2026-11-27 | #413 مفتوح |
| D109 | قفل التسلسل للورك فلو كله (التاسك يقفل ما بعده، وبعضها متوازٍ)، لا للمايلستون فقط. وُسّع من «milestones فقط». | 2026-11-27 | #444 و#451 و#453 مفتوحة |
| D110 | الوصول السريع للإعدادات: مركز موحد وزر gear في الصفحات ينقل لصفحة الإعداد المالكة، على كامل النظام. | 2026-11-27 | #348 منفذ. #402 مفتوح |
| D111 | الأنماط والبروفايلات: سمات وأشكال أيقونات لا ألوان فقط، بلا أسماء منصات خارجية، حفظ مجموعات، مفاتيح تفعيل بشكل السحب الأزرق. | 2026-11-27 | منفذ (#291، #331، #349، #358). شكل المفاتيح بحاجة لتأكيد |
| D112 | Inbox عائم كوضع من اللوحة الحالية (يُفتح ويُقفل ويتحرك)، وليس نافذة جديدة. اعتُمد 2026-11-27 20:32. | 2026-11-27 | #337 لوحة جانبية خلف الجرس منفذة. الوضع العائم قيد العمل (#467) |
| D113 | سياسة إشعارات مركزية (قرار 36: تخفيف كامل بما فيه البند 4). | 2026-11-27 | #455 مفتوح |
| D114 | بحث معمق في المنصات الأربع (حسابات وتجربة فعلية) وتنفيذ كل المزايا الملائمة. | 2026-11-26 إلى 11-27 | نُفذ كحزمة 1-19. ملف البحث لم يُحدّث |
| D115 | فحص أمني هجومي (ZAP على نسخة تجريبية محلية، تقرير حسب الخطورة، ولا تغيير أمني بلا موافقة المالك على كل إصلاح). قال المالك 2026-11-27 20:37: ليس الآن. بند في الخطة يُنفَّذ بعد اكتمال كل العمل. | 2026-11-27 | مؤجل. الموجود حالياً: CI و#441 و#448 مفتوحان |
| D116 | تمويل السيارات في الجانب التنفيذي. | 2026-11-26 | منفذ (#266) |
| D117 | توحيد شكل الجداول (Table standard). | 2026-11-27 | سلسلة P مفتوحة (#420 و#423 و#432 و#433 و#435 و#438 و#442 و#447) |
| D118 | مهندسو المواقع يرفعون صوراً، والرؤية حسب المنطقة. | 2026-11-27 | #316 و#284 منفذان. #414 مفتوح. تقييد الرؤية بالمنطقة بحاجة لتأكيد |
| D119 | تحميل بيانات المواقع لكل قائمة أو كاملة. | 2026-11-27 | #214 منفذ. #438 مفتوح |
| D120 | الأداء: اختبار حمل موثق، وتمرين استعادة، وفحص الوصول. اختبار الحمل على السيرفر الحقيقي مؤجل لما بعد اكتمال العمل. | 2026-11-27 | منفذ (#410، #422). التشغيل الحقيقي مؤجل |
| D121 | الرخص وبوابة الرخص (license gate). | 2026-11-27 | منفذ (#380، #404، #411) |
| D122 | قرارات ملغاة: طبقة تعدد المشاريع (ألغاها المالك 2026-11-26). إعادة كتابة تاريخ Git (تُجوهلت 2026-11-26). | 2026-11-26 | ملغاة، لا تنفيذ |
| D127 | نطاق المرحلة في الداشبورد: (1) فلتر سريع وتجميع حسب المرحلة، (2) بطاقة «نطاق المرحلة» تعرض عدد المواقع لكل مرحلة وتقدمها، (3) الرقم المستهدف يُحسب تلقائياً من النطاق ولا يُكتب يدوياً. التجاوز اليدوي استثناء فقط: مطفأ افتراضياً، يُفعَّل من الإعدادات، سبب إلزامي، ومسجل في سجل التدقيق، (4) جدول مرجعي للمراحل مؤجل. | 2026-11-27 | قيد العمل (وكيل الداشبورد) و#461 |
| D128 | سير العمل في الإعدادات موجود (Studio). الفجوات: صفحة قفل التسلسل (#444 و#451 و#453 مفتوحة)، ولا يوجد سير عمل ثانٍ مستقل. | 2026-11-27 | فجوات مفتوحة |
| D129 | حذف نسخ سير العمل القديمة المنشورة: يُسمح بشرط أن تكون غير الحالية، وبلا مواقع أو سجل عليها، مع إعادة إدخال كلمة المرور وسبب إلزامي وتدقيق ولقطة أرشيف قبل الحذف. | 2026-11-27 20:35 | معتمد، غير منفذ |
| D130 | سجل تأخير يومي كنوع داخل سجل المشاكل الموحد. | 2026-11-27 20:36 | معتمد، غير منفذ |
| D131 | إعادة تصميم Workflow Studio بثلاث قوائم وتعديل مباشر. | 2026-11-27 20:34 إلى 20:35 | معتمد، غير منفذ |

### جدول الأوزان الشجري (D90)
- مكانه: على الداشبورد الحالية تحت كروت النسب. لا إصدار v2.
- الشكل: صفوف رئيسية A1 إلى A8، كل صف ينفتح على بنوده الفرعية (مستويان فقط).
- مصدر الاتفاق: 2026-11-26 مساءً (وبدأ العمل عليه بطلب «ابدأ بكارت الشجر»)، وأُعيد تأكيده 2026-11-27.
- الوزن يقرأ من التاسكات (D91). المرحلة بلا وزن.
- الحالة يوم 2026-11-27: غير منفذ. لا يوجد في main ولا في أي PR أو فرع. التنفيذ يأتي كـPR مسودة مستقل بعد تثبيت هذا التسجيل.

### قاعدة المايلستون وMS4 والجيت (D93)
- RFI تلقائي لا يدوي. تاريخه هو تاريخ آخر مهمة في الموقع.
- الجيت (D53c في الكوميتات) يأخذ تاريخ المايلستون.
- D-1 يبدأ عند MS4 إن انطبق RFI، وعند MS1 إن كان RFI غير منطبق (قرار قديم في `docs/plans/2026-11-04-owner-answers-gap.md`، لم يتغير).
- التاريخ الناقص ثغرة في البيانات، وليس تاريخ اليوم.

### قاعدة الأسماء العربية (D92)
- مصطلحات معرّبة معتمدة، لا ترجمة حرفية.
- المعدات تبقى بأسمائها الإنجليزية.
- هوائي الراديو، هوائي التراسل، هوائي الطرفي.
- HLD = التصميم العام. LLD = التصميم الفني الدقيق.
- ترجمة 0546 في #458 مرفوضة (ملغاة). الجدول المصحح عند المالك لأربعة قرارات.

### نطاق المراحل
- داشبورد (D127): فلتر وتجميع حسب المرحلة، بطاقة نطاق المرحلة، والهدف يُحسب من النطاق. التجاوز اليدوي مطفأ افتراضياً ومن الإعدادات بسبب إلزامي ومدقق. الجدول المرجعي للمراحل مؤجل.
- حذف البيانات: P1 منفذ (#345)، P2 الأرشفة (#427) مفتوح، P6 فترة الانتظار (#454) مفتوح.
- الخريطة: المرحلة 1 منفذة، المرحلة 2 مفتوحة (#434).
- المعرض الموحد: مرحلتان من أربع (#362 ثم #364 مفتوح)، والباقي لاحق.
- سلسلة P لتوحيد الجداول مفتوحة (D117).
- لا تُضاف مراحل جديدة لأي ميزة بلا قرار مسجل هنا.
