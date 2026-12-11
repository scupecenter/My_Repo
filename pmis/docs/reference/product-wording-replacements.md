# Product wording replacements (K-3)

Wording-only fixes: the words the user sees use generic names only — the power register and team, and the fiber register and team — instead of the old party names. No code identifier, key, scope value, enum, error code, path, schema name, migration, seed or stored datum changes in this package. The full record of what changed, what did not change, and why, is here so a later reader can tell the two apart.

## Replacement vocabulary

| Old | English | Arabic |
| --- | --- | --- |
| GECOL (the power company / team / register) | power, Power, power team, power register | الكهرباء، فريق الكهرباء، سجل الكهرباء |
| HLC (the fiber company / team / register) | fiber, Fiber, fiber team, fiber register | الألياف، فريق الألياف، سجل الألياف |
| GECOL as a full company name in Arabic lists | the full name without the old abbreviation | الشركة العامة للكهرباء |
| HLC as a full company name in Arabic lists | the full name without the old abbreviation | شركة هاتف ليبيا |
| الجيكول (transliterated GECOL) | — | الكهرباء |

Scope phrases keep their meaning: "scope HLC" becomes "fiber scope" / "نطاق الألياف", "GECOL only" becomes "Power only" in prose, and "approved by HLC" becomes "approved by the fiber team" / "معتمدة من فريق الألياف".

## Changed values (146: 75 English, 71 Arabic)

Values only — the i18n keys are code identifiers and are unchanged (for example `nav.gecol`, `settings.tab_gecol-order`, `registers.hlc_pr_title` keep their keys).

| Key | English before → after | Arabic before → after |
| --- | --- | --- |
| `dailyPlan.company_unavailable` | `The companies list needs the Procurement, GECOL or HLC view.` → `The companies list needs the Procurement, power or fiber view.` | `قائمة الشركات تحتاج صلاحية الاطلاع على المشتريات أو GECOL أو HLC.` → `قائمة الشركات تحتاج صلاحية الاطلاع على المشتريات أو الكهرباء أو الألياف.` |
| `dash.delay.period.gecol` | `GECOL` → `Power` | `الشركة العامة للكهرباء (GECOL)` → `الشركة العامة للكهرباء` |
| `dash.delay.period.hlc` | `HLC` → `Fiber` | `شركة هاتف ليبيا (HLC)` → `شركة هاتف ليبيا` |
| `dash.delay.type.gecol` | `GECOL` → `Power` | `GECOL` → `الكهرباء` |
| `dash.delay.type.hlc` | `HLC` → `Fiber` | `HLC` → `الألياف` |
| `dash.ops.gecol_title` | `GECOL power` → `Power` | `كهرباء GECOL` → `الكهرباء` |
| `dash.ops.hlc_title` | `HLC fiber` → `Fiber` | `ألياف HLC` → `الألياف` |
| `dash.ops.open_gecol` | `GECOL register` → `Power register` | `سجل GECOL` → `سجل الكهرباء` |
| `dash.ops.open_hlc` | `HLC register` → `Fiber register` | `سجل HLC` → `سجل الألياف` |
| `dash.ops.readiness_title` | `Power and fiber readiness (GECOL / HLC)` → `Power and fiber readiness` | `جاهزية الكهرباء والألياف (GECOL / HLC)` → `جاهزية الكهرباء والألياف` |
| `dash.ops.unavailable_gecol` | `You cannot see the GECOL register, so these figures are not shown.` → `You cannot see the power register, so these figures are not shown.` | `لا يمكنك الاطلاع على سجل GECOL، لذا لا تظهر هذه الأرقام.` → `لا يمكنك الاطلاع على سجل الكهرباء، لذا لا تظهر هذه الأرقام.` |
| `dash.ops.unavailable_hlc` | `You cannot see the HLC register, so these figures are not shown.` → `You cannot see the fiber register, so these figures are not shown.` | `لا يمكنك الاطلاع على سجل HLC، لذا لا تظهر هذه الأرقام.` → `لا يمكنك الاطلاع على سجل الألياف، لذا لا تظهر هذه الأرقام.` |
| `delayp.parties.gecol` | `GECOL` → `Power` | `الشركة العامة للكهرباء (GECOL)` → `الشركة العامة للكهرباء` |
| `delayp.parties.hlc` | `HLC` → `Fiber` | `شركة هاتف ليبيا (HLC)` → `شركة هاتف ليبيا` |
| `deriveRules.note` | `A register can show a value taken from another register (for example the contractor of a GECOL record from Procurement). Only the configured value is shown, never the source record. It is computed when the record is read and is not stored. People who may see the target record see the value even without access to the source register. Each rule is audited when it is read.` → `A register can show a value taken from another register (for example the contractor of a power record from Procurement). Only the configured value is shown, never the source record. It is computed when the record is read and is not stored. People who may see the target record see the value even without access to the source register. Each rule is audited when it is read.` | `يمكن لسجل أن يعرض قيمة مأخوذة من سجل آخر (مثل مقاول سجل GECOL من Procurement). تظهر القيمة المحددة فقط ولا يظهر السجل المصدر أبدًا. تُحسب عند قراءة السجل ولا تُخزَّن. من يحق له رؤية السجل الهدف يرى القيمة حتى دون صلاحية على السجل المصدر. كل قراءة لقاعدة تُسجَّل في سجل التدقيق.` → `يمكن لسجل أن يعرض قيمة مأخوذة من سجل آخر (مثل مقاول سجل الكهرباء من Procurement). تظهر القيمة المحددة فقط ولا يظهر السجل المصدر أبدًا. تُحسب عند قراءة السجل ولا تُخزَّن. من يحق له رؤية السجل الهدف يرى القيمة حتى دون صلاحية على السجل المصدر. كل قراءة لقاعدة تُسجَّل في سجل التدقيق.` |
| `dr.cat_registers_hint` | `Tick one or more registers (Site Master, GECOL, HLC, Deliverables and the others). Registers that depend on a chosen one are added and shown.` → `Tick one or more registers (Site Master, Power, Fiber, Deliverables and the others). Registers that depend on a chosen one are added and shown.` | `اختر سجلاً أو أكثر (سجل المواقع، GECOL، HLC، المخرجات وغيرها). السجلات التي تعتمد على سجل مختار تُضاف وتظهر.` → `اختر سجلاً أو أكثر (سجل المواقع، الكهرباء، الألياف، المخرجات وغيرها). السجلات التي تعتمد على سجل مختار تُضاف وتظهر.` |
| `gecolHlcCounts.gecol` | `GECOL register` → `Power register` | `سجل GECOL` → `سجل الكهرباء` |
| `gecolHlcCounts.hlc` | `HLC register` → `Fiber register` | `سجل HLC` → `سجل الألياف` |
| `gecolHlcCounts.note` | `Read only. Counts the latest version of each record. Nothing here changes any data; it shows what is in the system before any move of GECOL or HLC data.` → `Read only. Counts the latest version of each record. Nothing here changes any data; it shows what is in the system before any move of power or fiber data.` | `للقراءة فقط. يعدّ آخر نسخة من كل سجل. لا يغيّر شيئاً؛ يبيّن ما في النظام قبل أي نقل لبيانات GECOL أو HLC.` → `للقراءة فقط. يعدّ آخر نسخة من كل سجل. لا يغيّر شيئاً؛ يبيّن ما في النظام قبل أي نقل لبيانات الكهرباء أو الألياف.` |
| `gecolHlcCounts.sites_gecol` | `Sites with the GECOL scope` → `Sites with the power scope` | `مواقع نطاق GECOL` → `مواقع نطاق الكهرباء` |
| `gecolHlcCounts.sites_hlc` | `Sites with the HLC scope` → `Sites with the fiber scope` | `مواقع نطاق HLC` → `مواقع نطاق الألياف` |
| `gecolHlcCounts.title` | `GECOL / HLC counts` → `Power / fiber counts` | `أعداد GECOL / HLC` → `أعداد الكهرباء / الألياف` |
| `gecolOrder.enabled` | `Warn the reviewer when the GECOL dates are out of order` → `Warn the reviewer when the power dates are out of order` | `نبّه المراجع عندما تكون تواريخ GECOL خارج الترتيب` → `نبّه المراجع عندما تكون تواريخ الكهرباء خارج الترتيب` |
| `gecolOrder.note` | `Each chain lists GECOL dates in their expected order. A step without a date is skipped; a later step dated before an earlier one warns the reviewer and never blocks. The order and the billing event are to be confirmed by the GECOL team (Q151), so the warnings are off by default.` → `Each chain lists power dates in their expected order. A step without a date is skipped; a later step dated before an earlier one warns the reviewer and never blocks. The order and the billing event are to be confirmed by the power team (Q151), so the warnings are off by default.` | `كل سلسلة تسرد تواريخ GECOL بترتيبها المتوقع. الخطوة التي ليس لها تاريخ تُتجاوز، والخطوة اللاحقة المؤرخة قبل سابقتها تنبّه المراجع ولا تمنع أبدًا. الترتيب وحدث الفوترة بانتظار تأكيد فريق GECOL (Q151)، لذلك التنبيهات معطلة افتراضيًا.` → `كل سلسلة تسرد تواريخ الكهرباء بترتيبها المتوقع. الخطوة التي ليس لها تاريخ تُتجاوز، والخطوة اللاحقة المؤرخة قبل سابقتها تنبّه المراجع ولا تمنع أبدًا. الترتيب وحدث الفوترة بانتظار تأكيد فريق الكهرباء (Q151)، لذلك التنبيهات معطلة افتراضيًا.` |
| `gecolOrder.title` | `GECOL order warnings` → `Power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الكهرباء` |
| `inbox.t_procurement_approved_hlc_execution_data_can_be_entered` | `Procurement approved: HLC execution data can be entered` → `Procurement approved: fiber execution data can be entered` | `اعتُمدت المشتريات: يمكن إدخال بيانات تنفيذ HLC` → `اعتُمدت المشتريات: يمكن إدخال بيانات تنفيذ الألياف` |
| `mi.load_registers` | `Also load the register sheets (RF & Design, Acquisition, Permission Log, PR-PO, GECOL, HLC, As-Built, Risk Register)` → `Also load the register sheets (RF & Design, Acquisition, Permission Log, PR-PO, Power, Fiber, As-Built, Risk Register)` | `حمّل أيضًا أوراق السجلات (RF & Design، الاستحواذ، سجل التصاريح، PR-PO، GECOL، HLC، As-Built، سجل المخاطر)` → `حمّل أيضًا أوراق السجلات (RF & Design، الاستحواذ، سجل التصاريح، PR-PO، الكهرباء، الألياف، As-Built، سجل المخاطر)` |
| `nav.gecol` | `GECOL Power` → `Power` | `كهرباء GECOL` → `الكهرباء` |
| `nav.hlc` | `HLC Fiber` → `Fiber` | — |
| `newSite.field.scope_gecol_power` | `GECOL power` → `Power` | `كهرباء GECOL` → `الكهرباء` |
| `newSite.field.scope_hlc_fiber` | `HLC fiber` → `Fiber` | `ألياف HLC` → `الألياف` |
| `newSite.scope_gecol_power` | `GECOL power` → `Power` | `كهرباء GECOL` → `الكهرباء` |
| `newSite.scope_hlc_fiber` | `HLC fiber` → `Fiber` | `ألياف HLC` → `الألياف` |
| `p4c.legacy_menu` | `Move old HLC requests to Procurement` → `Move old fiber requests to Procurement` | `نقل طلبات HLC القديمة إلى المشتريات` → `نقل طلبات الألياف القديمة إلى المشتريات` |
| `p4c.legacy_none` | `No old HLC request is left.` → `No old fiber request is left.` | `لم يبقَ أي طلب HLC قديم.` → `لم يبقَ أي طلب ألياف قديم.` |
| `p4c.legacy_note` | `Each HLC request entered before the move becomes a draft Procurement request of scope HLC, with only the number and the date it has. No approver and no HLC approval date are made up: the HLC team completes each draft and sends it for approval. Preview first.` → `Each fiber request entered before the move becomes a draft Procurement request of the fiber scope, with only the number and the date it has. No approver and no fiber approval date are made up: the fiber team completes each draft and sends it for approval. Preview first.` | `كل طلب HLC أُدخل قبل النقل يصبح مسودة طلب مشتريات بنطاق HLC، بالرقم والتاريخ الموجودين فقط. لا يُختلق معتمد ولا تاريخ موافقة HLC: يكمل فريق HLC كل مسودة ويرسلها للاعتماد. اعرض المعاينة أولًا.` → `كل طلب ألياف أُدخل قبل النقل يصبح مسودة طلب مشتريات بنطاق الألياف، بالرقم والتاريخ الموجودين فقط. لا يُختلق معتمد ولا تاريخ موافقة ألياف: يكمل فريق الألياف كل مسودة ويرسلها للاعتماد. اعرض المعاينة أولًا.` |
| `p4c.legacy_title` | `Old HLC requests to Procurement drafts (one time)` → `Old fiber requests to Procurement drafts (one time)` | `طلبات HLC القديمة إلى مسودات مشتريات (مرة واحدة)` → `طلبات الألياف القديمة إلى مسودات مشتريات (مرة واحدة)` |
| `p4c.prs_all_submitted` | `No request is named: every submitted HLC request of the site is required.` → `No request is named: every submitted fiber request of the site is required.` | `لم يُسمَّ أي طلب: كل طلب HLC مُرسل للموقع مطلوب.` → `لم يُسمَّ أي طلب: كل طلب ألياف مُرسل للموقع مطلوب.` |
| `p4c.prs_complete` | `All approved by HLC · {{date}}` → `All approved by the fiber team · {{date}}` | `كلها معتمدة من HLC · {{date}}` → `كلها معتمدة من فريق الألياف · {{date}}` |
| `p4c.prs_incomplete` | `{{n}} of {{total}} approved by HLC` → `{{n}} of {{total}} approved by the fiber team` | `{{n}} من {{total}} معتمدة من HLC` → `{{n}} من {{total}} معتمدة من فريق الألياف` |
| `p4c.prs_title` | `HLC purchase requests of this work (C3)` → `Fiber purchase requests of this work (C3)` | `طلبات شراء HLC لهذا العمل (C3)` → `طلبات شراء الألياف لهذا العمل (C3)` |
| `partyTypeMap.types.gecol` | `GECOL` → `Power` | — |
| `partyTypeMap.types.hlc` | `HLC` → `Fiber` | `HLC` → `الألياف` |
| `regErrors.gecol_party_required` | `A GECOL record is approved with its party.` → `A power record is approved with its party.` | `يُعتمد سجل GECOL مع جهته.` → `يُعتمد سجل الكهرباء مع جهته.` |
| `regErrors.hlc_scope_only` | `The HLC approval date belongs to scope HLC only.` → `The fiber approval date belongs to the fiber scope only.` | `تاريخ موافقة HLC خاص بالنطاق HLC فقط.` → `تاريخ موافقة الألياف خاص بنطاق الألياف فقط.` |
| `regErrors.no_approved_hlc_pr` | `Execution needs the HLC purchase request(s) of the site approved by HLC (C3) first, or an emergency exception.` → `Execution needs the fiber purchase request(s) of the site approved by the fiber team (C3) first, or an emergency exception.` | `التنفيذ يحتاج أولًا طلب (طلبات) شراء HLC للموقع معتمدة من HLC (C3)، أو استثناءً طارئًا.` → `التنفيذ يحتاج أولًا طلب (طلبات) شراء ألياف للموقع معتمدة من فريق الألياف (C3)، أو استثناءً طارئًا.` |
| `regErrors.not_hlc_pr` | `Not an HLC purchase request of this site.` → `Not a fiber purchase request of this site.` | `ليس طلب شراء HLC لهذا الموقع.` → `ليس طلب شراء ألياف لهذا الموقع.` |
| `regErrors.pr_exception_forbidden` | `Only a person with the administer right on HLC (or a System Admin) may give an emergency exception.` → `Only a person with the administer right on the fiber register (or a System Admin) may give an emergency exception.` | `لا يمنح الاستثناء الطارئ إلا من يملك صلاحية الإدارة على HLC (أو مسؤول النظام).` → `لا يمنح الاستثناء الطارئ إلا من يملك صلاحية الإدارة على سجل الألياف (أو مسؤول النظام).` |
| `regWarnings.approval_before_pr` | `The HLC approval date is before the PR date.` → `The fiber approval date is before the PR date.` | `تاريخ موافقة HLC يسبق تاريخ طلب الشراء.` → `تاريخ موافقة الألياف يسبق تاريخ طلب الشراء.` |
| `regWarnings.before_hlc_approval` | `{{field}} is before the HLC approval date.` → `{{field}} is before the fiber approval date.` | `{{field}} يسبق تاريخ موافقة HLC.` → `{{field}} يسبق تاريخ موافقة الألياف.` |
| `regWarnings.before_link_received` | `The installation is before the link was received from HLC.` → `The installation is before the link was received from the fiber team.` | `التركيب يسبق استلام الوصلة من HLC.` → `التركيب يسبق استلام الوصلة من فريق الألياف.` |
| `regWarnings.hlc_not_approved` | `The HLC purchase request has no HLC approval date yet.` → `The fiber purchase request has no fiber approval date yet.` | `لا يحمل طلب شراء HLC تاريخ موافقة HLC بعد.` → `لا يحمل طلب شراء الألياف تاريخ موافقة الألياف بعد.` |
| `regWarnings.hlc_prs_incomplete` | `Not every HLC purchase request of the scope is approved by HLC yet.` → `Not every fiber purchase request of the scope is approved by the fiber team yet.` | `ليست كل طلبات شراء HLC للنطاق معتمدة من HLC بعد.` → `ليست كل طلبات شراء الألياف للنطاق معتمدة من فريق الألياف بعد.` |
| `regWarnings.hlc_prs_not_linked` | `The site has several HLC purchase requests: name the ones this record covers.` → `The site has several fiber purchase requests: name the ones this record covers.` | `للموقع عدة طلبات شراء HLC: سمِّ الطلبات التي يغطيها هذا السجل.` → `للموقع عدة طلبات شراء ألياف: سمِّ الطلبات التي يغطيها هذا السجل.` |
| `regWarnings.no_approved_hlc_pr` | `The site has no approved HLC purchase request in Procurement yet.` → `The site has no approved fiber purchase request in Procurement yet.` | `لا يوجد بعد طلب شراء HLC معتمد في المشتريات لهذا الموقع.` → `لا يوجد بعد طلب شراء ألياف معتمد في المشتريات لهذا الموقع.` |
| `regWarnings.pr_exception_used` | `Emergency exception: execution without the approved HLC purchase request(s).` → `Emergency exception: execution without the approved fiber purchase request(s).` | `استثناء طارئ: تنفيذ بدون طلب (طلبات) شراء HLC معتمدة.` → `استثناء طارئ: تنفيذ بدون طلب (طلبات) شراء ألياف معتمدة.` |
| `registers.hlc_legacy_body` | `Request {{no}} of {{date}}. Read only: the HLC purchase request is now entered in Procurement (scope HLC).` → `Request {{no}} of {{date}}. Read only: the fiber purchase request is now entered in Procurement (fiber scope).` | `الطلب {{no}} بتاريخ {{date}}. للقراءة فقط: يُدخل طلب شراء HLC الآن في المشتريات (النطاق HLC).` → `الطلب {{no}} بتاريخ {{date}}. للقراءة فقط: يُدخل طلب شراء الألياف الآن في المشتريات (نطاق الألياف).` |
| `registers.hlc_pr_approved` | `HLC approval: {{date}}` → `Fiber approval: {{date}}` | `موافقة HLC: {{date}}` → `موافقة الألياف: {{date}}` |
| `registers.hlc_pr_missing` | `No approved HLC purchase request in Procurement for this site yet.` → `No approved fiber purchase request in Procurement for this site yet.` | `لا يوجد بعد طلب شراء HLC معتمد في المشتريات لهذا الموقع.` → `لا يوجد بعد طلب شراء ألياف معتمد في المشتريات لهذا الموقع.` |
| `registers.hlc_pr_not_approved` | `HLC has not approved it yet.` → `The fiber team has not approved it yet.` | `لم توافق HLC عليه بعد.` → `لم يوافق فريق الألياف عليه بعد.` |
| `registers.hlc_pr_title` | `HLC purchase request` → `Fiber purchase request` | `طلب شراء HLC` → `طلب شراء الألياف` |
| `registers.owner_gecol` | `The GECOL team enters its own purchase request and the power steps here, one row per site.` → `The power team enters its own purchase request and the power steps here, one row per site.` | `يُدخل فريق الجيكول طلب الشراء الخاص به وخطوات الكهرباء هنا، صف واحد لكل موقع.` → `يُدخل فريق الكهرباء طلب الشراء الخاص به وخطوات الكهرباء هنا، صف واحد لكل موقع.` |
| `registers.owner_hlc` | `The HLC Fiber Team enters the fiber execution here, one row per site: link received, installation, TX link test and in service. The HLC purchase request is entered in Procurement (scope HLC).` → `The fiber team enters the fiber execution here, one row per site: link received, installation, TX link test and in service. The fiber purchase request is entered in Procurement (fiber scope).` | `يُدخل فريق ألياف HLC هنا تنفيذ الألياف، صف واحد لكل موقع: استلام الوصلة والتركيب وفحص وصلة TX ودخول الخدمة. ويُدخل طلب شراء HLC في المشتريات (النطاق HLC).` → `يُدخل فريق الألياف هنا تنفيذ الألياف، صف واحد لكل موقع: استلام الوصلة والتركيب وفحص وصلة TX ودخول الخدمة. ويُدخل طلب شراء الألياف في المشتريات (نطاق الألياف).` |
| `registers.owner_procurement` | `Procurement enters the purchase requests here. The HLC Fiber Team enters the HLC purchase requests here too (scope HLC). The GECOL team enters its request in the GECOL register.` → `Procurement enters the purchase requests here. The fiber team enters the fiber purchase requests here too (fiber scope). The power team enters its request in the power register.` | `تُدخل المشتريات هنا طلبات الشراء. ويُدخل فريق ألياف HLC هنا أيضاً طلبات شراء HLC (النطاق HLC). أما فريق الجيكول فيُدخل طلبه في سجل الجيكول.` → `تُدخل المشتريات هنا طلبات الشراء. ويُدخل فريق الألياف هنا أيضاً طلبات شراء الألياف (نطاق الألياف). أما فريق الكهرباء فيُدخل طلبه في سجل الكهرباء.` |
| `registers.scope_hlc_only` | `You may enter scope HLC only (HLC Fiber Team).` → `You may enter the fiber scope only (fiber team).` | `يمكنك إدخال النطاق HLC فقط (فريق ألياف HLC).` → `يمكنك إدخال نطاق الألياف فقط (فريق الألياف).` |
| `scopeFlags.cols.scope_gecol_power` | `GECOL power` → `Power` | — |
| `scopeFlags.cols.scope_hlc_fiber` | `HLC fiber` → `Fiber` | `ألياف HLC` → `الألياف` |
| `scopeFlags.sysdef.gecol` | `GECOL power` → `Power` | — |
| `scopeFlags.sysdef.hlc` | `HLC fiber` → `Fiber` | `ألياف HLC` → `الألياف` |
| `settings.section_data_counts` | `GECOL / HLC counts` → `Power / fiber counts` | `أعداد GECOL / HLC` → `أعداد الكهرباء / الألياف` |
| `settings.section_registers_gecol` | `GECOL order warnings` → `Power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الكهرباء` |
| `settings.tab_gecol-order` | `GECOL order warnings` → `Power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الكهرباء` |
| `slaSet.end_gecol_installation_finish` | `GECOL installation finish` → `Power installation finish` | `انتهاء تركيب GECOL` → `انتهاء تركيب الكهرباء` |
| `slaSet.end_hlc_in_service_date` | `HLC in-service date` → `Fiber in-service date` | `تاريخ تشغيل HLC` → `تاريخ تشغيل الألياف` |
| `slaSet.end_hlc_installation_date` | `HLC installation date` → `Fiber installation date` | `تاريخ تركيب HLC` → `تاريخ تركيب الألياف` |

## OpenAPI descriptions changed (30)

Pure-prose descriptions only. Each line below is a description or summary whose wording changed; the surrounding schema, path, operation id, enum and example are untouched.

- `procurement_entity_ids` (scope HLC → fiber scope).
- Duplicate check for Procurement and the power register (`pr_no`).
- Duplicate-record note: the power and fiber registers have one per site.
- Matrix-row note: its L1 enters the fiber purchase requests.
- SLA end events: the power installation finish (C-2) and the fiber installation date (C-4).
- Historical load sheet list: Power, Fiber (two places: the import description and the 0.15.11 note).
- Scope list note: the fiber scope is entered by the fiber team.
- Procurement contractor: power and fiber records only; fiber company; `external_party` of a power or fiber record.
- Purchase-request check: fiber records only; every fiber request of the site.
- Purchase-request completion: a fiber approval date; the latest fiber approval date.
- Dashboard readiness: power and fiber readiness; the readiness of one utility (power or fiber).
- Dashboard readiness parts: power only / fiber only (four fields).
- Link fallback: the fiber register keeps it.
- Derived-contractor seed note: the power and fiber contractor from Procurement.
- Order warnings: power-register date fields; the power team confirms it; power order warnings (settings endpoint summaries and description).
- Contractor pick: companies a Procurement, power or fiber record can name.
- Versioning: power and fiber — a new request is a new version of the site's record.

## Deliberately NOT changed

These still carry the old names, because changing them would change behaviour, data or history — not wording. Renaming any of them needs a separate identifier decision with a data migration; it is not part of this wording-only package.

- **History**: the changelog section of `openapi.yaml` (lines ~13–372) and every historical note. History is not rewritten.
- **Register keys, scope values and enums**: `gecol` / `hlc` as register keys, `DelayParty` values, `party` enum values, `PR:HLC`, the engine flag list (`gecol`, `hlc`), `required_for` company types, register-key enumerations. The i18n keys that name them (`nav.gecol`, `dash.delay.type.gecol`, `scopeFlags.*`, `partyTypeMap.*`, `gecolHlcCounts.*` keys) are code identifiers and stay.
- **Paths, operation ids and schema names**: `/registers/hlc/...`, `/reports/gecol-hlc-counts`, `/settings/gecol-order-warnings`, `setHlcPurchaseRequests`, `GecolHlcCounts`, `HlcPurchaseRequests`, `HlcLegacyMigration`, `GecolOrderWarnings`, `DashboardOpsGecolHlc`.
- **Field and property names**: `hlc_approval_date`, `approved_by_hlc`, `gecol_power`, `hlc_fiber`, `scope_gecol_power`, `with_gecol_scope`, `with_hlc_scope`, `gecol_hlc`, `gecol` / `hlc` response properties.
- **Codes**: matrix row `procurement_hlc`, error codes (`no_approved_hlc_pr`, `hlc_not_approved`, `before_hlc_approval`, `before_link_received`, `hlc_prs_incomplete`, `hlc_prs_not_linked`, `pr_exception_used`, `gecol_order`, `billing_before_event`, `routed_to_gecol`), template `TPL-GECOL`, sheet names in seed/import code.
- **Seed data and seed descriptions**: the specialization-to-group seed (`GECOL the group CW and GECOL; HLC Fiber (exempt: no team needed)`), `(seed: HLC)` notes, the derived-flow seed (`Procurement scope HLC to HLC`), the TOTP issuer `GSDN Workspace` (changing it would invalidate existing authenticator entries) and the `X-GSDN-*` header names.
- **Examples of derived values**: `entity_label` examples (`GECOL · TR-0001`) — the label is derived from the register; it follows the register display name and is flagged as a follow-up, not guessed here.
- **File and path names**: migration names, `gecol.csv` / `hlc.csv` register maps, the `gecol-order-warnings` settings files, `GSDN_Rebuild_Decisions.md`, `GSDN_User_Manual.html`, `legacy-dashboard/GSDN_Dashboard.html`, walkthrough images. Historical and reference files are left alone.
- **The `hlc` register key in code** (`Register.tsx` line `{key === "hlc" && (<HlcLegacyDialog .../>)}`): a functional register key, left alone.

## Guard

`pmis/apps/web/src/i18n/noLegacyPartyNames.test.ts` asserts that no locale VALUE (keys excluded) contains an old party name, in either language. It runs inside the existing web unit tests, so no CI wiring is needed. If a later change reintroduces an old name in wording, the test fails.

## Gap: the ADDs table

The package was specified against an ADDs table (the source of the 107 PRs) that this build could not obtain — the source is blocked from it. The work therefore covers the live main wording surface exhaustively instead: every locale value (146 changed, zero old-name hits left in values, verified by a full value scan) and every pure-prose OpenAPI description (30 changed). If the ADDs table becomes available, it should be checked against this record: anything in it that is not listed here is still owed.
