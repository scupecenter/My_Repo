# Product wording replacements (K-3)

Wording-only fixes: the words the user sees use generic names only — Grid power (الشبكة الكهربائية) and Optical fiber (الألياف الضوئية), for the registers, teams, scopes and parties — instead of the old party names, including either Arabic company name. No code identifier, key, scope value, enum, error code, path, schema name, migration, seed or stored datum changes in this package. The full record of what changed, what did not change, and why, is here so a later reader can tell the two apart.

## Replacement vocabulary

| Old | English | Arabic |
| --- | --- | --- |
| GECOL (the grid power company / team / register) | grid power, Grid power, grid power team, grid power register | الشبكة الكهربائية، فريق الشبكة الكهربائية، سجل الشبكة الكهربائية |
| HLC (the optical fiber company / team / register) | optical fiber, Optical fiber, optical fiber team, optical fiber register | الألياف الضوئية، فريق الألياف الضوئية، سجل الألياف الضوئية |
| GECOL as a full company name in Arabic lists | Grid power (the Arabic company name is deleted, not kept) | الشبكة الكهربائية |
| HLC as a full company name in Arabic lists | Optical fiber (the Arabic company name is deleted, not kept) | الألياف الضوئية |
| الجيكول (transliterated GECOL) / الفايبر (transliterated fiber) | — | الشبكة الكهربائية / الألياف الضوئية |

Scope phrases keep their meaning: "scope HLC" becomes "optical fiber scope" / "نطاق الألياف الضوئية", "GECOL only" becomes "Grid power only" in prose, and "approved by HLC" becomes "approved by the optical fiber team" / "معتمدة من فريق الألياف الضوئية".

## Changed values (161: 81 English, 80 Arabic)

Values only — the i18n keys are code identifiers and are unchanged (for example `nav.gecol`, `settings.tab_gecol-order`, `registers.hlc_pr_title` keep their keys).

| Key | English before → after | Arabic before → after |
| --- | --- | --- |
| `dailyPlan.company_unavailable` | `The companies list needs the Procurement, GECOL or HLC view.` → `The companies list needs the Procurement, grid power or optical fiber view.` | `قائمة الشركات تحتاج صلاحية الاطلاع على المشتريات أو GECOL أو HLC.` → `قائمة الشركات تحتاج صلاحية الاطلاع على المشتريات أو الشبكة الكهربائية أو الألياف الضوئية.` |
| `dash.delay.period.gecol` | `GECOL` → `Grid power` | `الشركة العامة للكهرباء (GECOL)` → `الشبكة الكهربائية` |
| `dash.delay.period.hlc` | `HLC` → `Optical fiber` | `شركة هاتف ليبيا (HLC)` → `الألياف الضوئية` |
| `dash.delay.type.gecol` | `GECOL` → `Grid power` | `GECOL` → `الشبكة الكهربائية` |
| `dash.delay.type.hlc` | `HLC` → `Optical fiber` | `HLC` → `الألياف الضوئية` |
| `dash.ops.gecol_title` | `GECOL power` → `Grid power` | `كهرباء GECOL` → `الشبكة الكهربائية` |
| `dash.ops.hlc_title` | `HLC fiber` → `Optical fiber` | `ألياف HLC` → `الألياف الضوئية` |
| `dash.ops.open_gecol` | `GECOL register` → `Grid power register` | `سجل GECOL` → `سجل الشبكة الكهربائية` |
| `dash.ops.open_hlc` | `HLC register` → `Optical fiber register` | `سجل HLC` → `سجل الألياف الضوئية` |
| `dash.ops.readiness_title` | `Power and fiber readiness (GECOL / HLC)` → `Grid power and optical fiber readiness` | `جاهزية الكهرباء والألياف (GECOL / HLC)` → `جاهزية الشبكة الكهربائية والألياف الضوئية` |
| `dash.ops.unavailable_gecol` | `You cannot see the GECOL register, so these figures are not shown.` → `You cannot see the grid power register, so these figures are not shown.` | `لا يمكنك الاطلاع على سجل GECOL، لذا لا تظهر هذه الأرقام.` → `لا يمكنك الاطلاع على سجل الشبكة الكهربائية، لذا لا تظهر هذه الأرقام.` |
| `dash.ops.unavailable_hlc` | `You cannot see the HLC register, so these figures are not shown.` → `You cannot see the optical fiber register, so these figures are not shown.` | `لا يمكنك الاطلاع على سجل HLC، لذا لا تظهر هذه الأرقام.` → `لا يمكنك الاطلاع على سجل الألياف الضوئية، لذا لا تظهر هذه الأرقام.` |
| `delayp.parties.gecol` | `GECOL` → `Grid power` | `الشركة العامة للكهرباء (GECOL)` → `الشبكة الكهربائية` |
| `delayp.parties.hlc` | `HLC` → `Optical fiber` | `شركة هاتف ليبيا (HLC)` → `الألياف الضوئية` |
| `deriveRules.note` | `A register can show a value taken from another register (for example the contractor of a GECOL record from Procurement). Only the configured value is shown, never the source record. It is computed when the record is read and is not stored. People who may see the target record see the value even without access to the source register. Each rule is audited when it is read.` → `A register can show a value taken from another register (for example the contractor of a grid power record from Procurement). Only the configured value is shown, never the source record. It is computed when the record is read and is not stored. People who may see the target record see the value even without access to the source register. Each rule is audited when it is read.` | `يمكن لسجل أن يعرض قيمة مأخوذة من سجل آخر (مثل مقاول سجل GECOL من Procurement). تظهر القيمة المحددة فقط ولا يظهر السجل المصدر أبدًا. تُحسب عند قراءة السجل ولا تُخزَّن. من يحق له رؤية السجل الهدف يرى القيمة حتى دون صلاحية على السجل المصدر. كل قراءة لقاعدة تُسجَّل في سجل التدقيق.` → `يمكن لسجل أن يعرض قيمة مأخوذة من سجل آخر (مثل مقاول سجل الشبكة الكهربائية من Procurement). تظهر القيمة المحددة فقط ولا يظهر السجل المصدر أبدًا. تُحسب عند قراءة السجل ولا تُخزَّن. من يحق له رؤية السجل الهدف يرى القيمة حتى دون صلاحية على السجل المصدر. كل قراءة لقاعدة تُسجَّل في سجل التدقيق.` |
| `dr.cat_registers_hint` | `Tick one or more registers (Site Master, GECOL, HLC, Deliverables and the others). Registers that depend on a chosen one are added and shown.` → `Tick one or more registers (Site Master, Grid power, Optical fiber, Deliverables and the others). Registers that depend on a chosen one are added and shown.` | `اختر سجلاً أو أكثر (سجل المواقع، GECOL، HLC، المخرجات وغيرها). السجلات التي تعتمد على سجل مختار تُضاف وتظهر.` → `اختر سجلاً أو أكثر (سجل المواقع، الشبكة الكهربائية، الألياف الضوئية، المخرجات وغيرها). السجلات التي تعتمد على سجل مختار تُضاف وتظهر.` |
| `gecolHlcCounts.gecol` | `GECOL register` → `Grid power register` | `سجل GECOL` → `سجل الشبكة الكهربائية` |
| `gecolHlcCounts.hlc` | `HLC register` → `Optical fiber register` | `سجل HLC` → `سجل الألياف الضوئية` |
| `gecolHlcCounts.note` | `Read only. Counts the latest version of each record. Nothing here changes any data; it shows what is in the system before any move of GECOL or HLC data.` → `Read only. Counts the latest version of each record. Nothing here changes any data; it shows what is in the system before any move of grid power or optical fiber data.` | `للقراءة فقط. يعدّ آخر نسخة من كل سجل. لا يغيّر شيئاً؛ يبيّن ما في النظام قبل أي نقل لبيانات GECOL أو HLC.` → `للقراءة فقط. يعدّ آخر نسخة من كل سجل. لا يغيّر شيئاً؛ يبيّن ما في النظام قبل أي نقل لبيانات الشبكة الكهربائية أو الألياف الضوئية.` |
| `gecolHlcCounts.sites_gecol` | `Sites with the GECOL scope` → `Sites with the grid power scope` | `مواقع نطاق GECOL` → `مواقع نطاق الشبكة الكهربائية` |
| `gecolHlcCounts.sites_hlc` | `Sites with the HLC scope` → `Sites with the optical fiber scope` | `مواقع نطاق HLC` → `مواقع نطاق الألياف الضوئية` |
| `gecolHlcCounts.title` | `GECOL / HLC counts` → `Grid power / optical fiber counts` | `أعداد GECOL / HLC` → `أعداد الشبكة الكهربائية / الألياف الضوئية` |
| `gecolOrder.enabled` | `Warn the reviewer when the GECOL dates are out of order` → `Warn the reviewer when the grid power dates are out of order` | `نبّه المراجع عندما تكون تواريخ GECOL خارج الترتيب` → `نبّه المراجع عندما تكون تواريخ الشبكة الكهربائية خارج الترتيب` |
| `gecolOrder.note` | `Each chain lists GECOL dates in their expected order. A step without a date is skipped; a later step dated before an earlier one warns the reviewer and never blocks. The order and the billing event are to be confirmed by the GECOL team (Q151), so the warnings are off by default.` → `Each chain lists grid power dates in their expected order. A step without a date is skipped; a later step dated before an earlier one warns the reviewer and never blocks. The order and the billing event are to be confirmed by the grid power team (Q151), so the warnings are off by default.` | `كل سلسلة تسرد تواريخ GECOL بترتيبها المتوقع. الخطوة التي ليس لها تاريخ تُتجاوز، والخطوة اللاحقة المؤرخة قبل سابقتها تنبّه المراجع ولا تمنع أبدًا. الترتيب وحدث الفوترة بانتظار تأكيد فريق GECOL (Q151)، لذلك التنبيهات معطلة افتراضيًا.` → `كل سلسلة تسرد تواريخ الشبكة الكهربائية بترتيبها المتوقع. الخطوة التي ليس لها تاريخ تُتجاوز، والخطوة اللاحقة المؤرخة قبل سابقتها تنبّه المراجع ولا تمنع أبدًا. الترتيب وحدث الفوترة بانتظار تأكيد فريق الشبكة الكهربائية (Q151)، لذلك التنبيهات معطلة افتراضيًا.` |
| `gecolOrder.title` | `GECOL order warnings` → `Grid power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الشبكة الكهربائية` |
| `inbox.t_procurement_approved_hlc_execution_data_can_be_entered` | `Procurement approved: HLC execution data can be entered` → `Procurement approved: optical fiber execution data can be entered` | `اعتُمدت المشتريات: يمكن إدخال بيانات تنفيذ HLC` → `اعتُمدت المشتريات: يمكن إدخال بيانات تنفيذ الألياف الضوئية` |
| `mi.load_registers` | `Also load the register sheets (RF & Design, Acquisition, Permission Log, PR-PO, GECOL, HLC, As-Built, Risk Register)` → `Also load the register sheets (RF & Design, Acquisition, Permission Log, PR-PO, Grid power, Optical fiber, As-Built, Risk Register)` | `حمّل أيضًا أوراق السجلات (RF & Design، الاستحواذ، سجل التصاريح، PR-PO، GECOL، HLC، As-Built، سجل المخاطر)` → `حمّل أيضًا أوراق السجلات (RF & Design، الاستحواذ، سجل التصاريح، PR-PO، الشبكة الكهربائية، الألياف الضوئية، As-Built، سجل المخاطر)` |
| `nav.gecol` | `GECOL Power` → `Grid power` | `كهرباء GECOL` → `الشبكة الكهربائية` |
| `nav.hlc` | `HLC Fiber` → `Optical fiber` | `الفايبر` → `الألياف الضوئية` |
| `newSite.field.scope_gecol_power` | `GECOL power` → `Grid power` | `كهرباء GECOL` → `الشبكة الكهربائية` |
| `newSite.field.scope_hlc_fiber` | `HLC fiber` → `Optical fiber` | `ألياف HLC` → `الألياف الضوئية` |
| `newSite.scope_gecol_power` | `GECOL power` → `Grid power` | `كهرباء GECOL` → `الشبكة الكهربائية` |
| `newSite.scope_hlc_fiber` | `HLC fiber` → `Optical fiber` | `ألياف HLC` → `الألياف الضوئية` |
| `p4c.legacy_menu` | `Move old HLC requests to Procurement` → `Move old optical fiber requests to Procurement` | `نقل طلبات HLC القديمة إلى المشتريات` → `نقل طلبات الألياف الضوئية القديمة إلى المشتريات` |
| `p4c.legacy_none` | `No old HLC request is left.` → `No old optical fiber request is left.` | `لم يبقَ أي طلب HLC قديم.` → `لم يبقَ أي طلب ألياف ضوئية قديم.` |
| `p4c.legacy_note` | `Each HLC request entered before the move becomes a draft Procurement request of scope HLC, with only the number and the date it has. No approver and no HLC approval date are made up: the HLC team completes each draft and sends it for approval. Preview first.` → `Each optical fiber request entered before the move becomes a draft Procurement request of the optical fiber scope, with only the number and the date it has. No approver and no optical fiber approval date are made up: the optical fiber team completes each draft and sends it for approval. Preview first.` | `كل طلب HLC أُدخل قبل النقل يصبح مسودة طلب مشتريات بنطاق HLC، بالرقم والتاريخ الموجودين فقط. لا يُختلق معتمد ولا تاريخ موافقة HLC: يكمل فريق HLC كل مسودة ويرسلها للاعتماد. اعرض المعاينة أولًا.` → `كل طلب ألياف ضوئية أُدخل قبل النقل يصبح مسودة طلب مشتريات بنطاق الألياف الضوئية، بالرقم والتاريخ الموجودين فقط. لا يُختلق معتمد ولا تاريخ موافقة ألياف ضوئية: يكمل فريق الألياف الضوئية كل مسودة ويرسلها للاعتماد. اعرض المعاينة أولًا.` |
| `p4c.legacy_title` | `Old HLC requests to Procurement drafts (one time)` → `Old optical fiber requests to Procurement drafts (one time)` | `طلبات HLC القديمة إلى مسودات مشتريات (مرة واحدة)` → `طلبات الألياف الضوئية القديمة إلى مسودات مشتريات (مرة واحدة)` |
| `p4c.prs_all_submitted` | `No request is named: every submitted HLC request of the site is required.` → `No request is named: every submitted optical fiber request of the site is required.` | `لم يُسمَّ أي طلب: كل طلب HLC مُرسل للموقع مطلوب.` → `لم يُسمَّ أي طلب: كل طلب ألياف ضوئية مُرسل للموقع مطلوب.` |
| `p4c.prs_complete` | `All approved by HLC · {{date}}` → `All approved by the optical fiber team · {{date}}` | `كلها معتمدة من HLC · {{date}}` → `كلها معتمدة من فريق الألياف الضوئية · {{date}}` |
| `p4c.prs_incomplete` | `{{n}} of {{total}} approved by HLC` → `{{n}} of {{total}} approved by the optical fiber team` | `{{n}} من {{total}} معتمدة من HLC` → `{{n}} من {{total}} معتمدة من فريق الألياف الضوئية` |
| `p4c.prs_title` | `HLC purchase requests of this work (C3)` → `Optical fiber purchase requests of this work (C3)` | `طلبات شراء HLC لهذا العمل (C3)` → `طلبات شراء الألياف الضوئية لهذا العمل (C3)` |
| `partyTypeMap.types.gecol` | `GECOL` → `Grid power` | `الكهرباء` → `الشبكة الكهربائية` |
| `partyTypeMap.types.hlc` | `HLC` → `Optical fiber` | `HLC` → `الألياف الضوئية` |
| `regErrors.gecol_party_required` | `A GECOL record is approved with its party.` → `A grid power record is approved with its party.` | `يُعتمد سجل GECOL مع جهته.` → `يُعتمد سجل الشبكة الكهربائية مع جهته.` |
| `regErrors.hlc_scope_only` | `The HLC approval date belongs to scope HLC only.` → `The optical fiber approval date belongs to the optical fiber scope only.` | `تاريخ موافقة HLC خاص بالنطاق HLC فقط.` → `تاريخ موافقة الألياف الضوئية خاص بنطاق الألياف الضوئية فقط.` |
| `regErrors.no_approved_hlc_pr` | `Execution needs the HLC purchase request(s) of the site approved by HLC (C3) first, or an emergency exception.` → `Execution needs the optical fiber purchase request(s) of the site approved by the optical fiber team (C3) first, or an emergency exception.` | `التنفيذ يحتاج أولًا طلب (طلبات) شراء HLC للموقع معتمدة من HLC (C3)، أو استثناءً طارئًا.` → `التنفيذ يحتاج أولًا طلب (طلبات) شراء ألياف ضوئية للموقع معتمدة من فريق الألياف الضوئية (C3)، أو استثناءً طارئًا.` |
| `regErrors.not_hlc_pr` | `Not an HLC purchase request of this site.` → `Not an optical optical fiber purchase request of this site.` | `ليس طلب شراء HLC لهذا الموقع.` → `ليس طلب شراء ألياف ضوئية لهذا الموقع.` |
| `regErrors.pr_exception_forbidden` | `Only a person with the administer right on HLC (or a System Admin) may give an emergency exception.` → `Only a person with the administer right on the optical fiber register (or a System Admin) may give an emergency exception.` | `لا يمنح الاستثناء الطارئ إلا من يملك صلاحية الإدارة على HLC (أو مسؤول النظام).` → `لا يمنح الاستثناء الطارئ إلا من يملك صلاحية الإدارة على سجل الألياف الضوئية (أو مسؤول النظام).` |
| `regWarnings.approval_before_pr` | `The HLC approval date is before the PR date.` → `The optical fiber approval date is before the PR date.` | `تاريخ موافقة HLC يسبق تاريخ طلب الشراء.` → `تاريخ موافقة الألياف الضوئية يسبق تاريخ طلب الشراء.` |
| `regWarnings.before_hlc_approval` | `{{field}} is before the HLC approval date.` → `{{field}} is before the optical fiber approval date.` | `{{field}} يسبق تاريخ موافقة HLC.` → `{{field}} يسبق تاريخ موافقة الألياف الضوئية.` |
| `regWarnings.before_link_received` | `The installation is before the link was received from HLC.` → `The installation is before the link was received from the optical fiber team.` | `التركيب يسبق استلام الوصلة من HLC.` → `التركيب يسبق استلام الوصلة من فريق الألياف الضوئية.` |
| `regWarnings.hlc_not_approved` | `The HLC purchase request has no HLC approval date yet.` → `The optical fiber purchase request has no optical fiber approval date yet.` | `لا يحمل طلب شراء HLC تاريخ موافقة HLC بعد.` → `لا يحمل طلب شراء الألياف الضوئية تاريخ موافقة الألياف الضوئية بعد.` |
| `regWarnings.hlc_prs_incomplete` | `Not every HLC purchase request of the scope is approved by HLC yet.` → `Not every optical fiber purchase request of the scope is approved by the optical fiber team yet.` | `ليست كل طلبات شراء HLC للنطاق معتمدة من HLC بعد.` → `ليست كل طلبات شراء الألياف الضوئية للنطاق معتمدة من فريق الألياف الضوئية بعد.` |
| `regWarnings.hlc_prs_not_linked` | `The site has several HLC purchase requests: name the ones this record covers.` → `The site has several optical fiber purchase requests: name the ones this record covers.` | `للموقع عدة طلبات شراء HLC: سمِّ الطلبات التي يغطيها هذا السجل.` → `للموقع عدة طلبات شراء ألياف ضوئية: سمِّ الطلبات التي يغطيها هذا السجل.` |
| `regWarnings.no_approved_hlc_pr` | `The site has no approved HLC purchase request in Procurement yet.` → `The site has no approved optical fiber purchase request in Procurement yet.` | `لا يوجد بعد طلب شراء HLC معتمد في المشتريات لهذا الموقع.` → `لا يوجد بعد طلب شراء ألياف ضوئية معتمد في المشتريات لهذا الموقع.` |
| `regWarnings.pr_exception_used` | `Emergency exception: execution without the approved HLC purchase request(s).` → `Emergency exception: execution without the approved optical fiber purchase request(s).` | `استثناء طارئ: تنفيذ بدون طلب (طلبات) شراء HLC معتمدة.` → `استثناء طارئ: تنفيذ بدون طلب (طلبات) شراء ألياف ضوئية معتمدة.` |
| `registers.hlc_legacy_body` | `Request {{no}} of {{date}}. Read only: the HLC purchase request is now entered in Procurement (scope HLC).` → `Request {{no}} of {{date}}. Read only: the optical fiber purchase request is now entered in Procurement (optical fiber scope).` | `الطلب {{no}} بتاريخ {{date}}. للقراءة فقط: يُدخل طلب شراء HLC الآن في المشتريات (النطاق HLC).` → `الطلب {{no}} بتاريخ {{date}}. للقراءة فقط: يُدخل طلب شراء الألياف الضوئية الآن في المشتريات (نطاق الألياف الضوئية).` |
| `registers.hlc_pr_approved` | `HLC approval: {{date}}` → `Optical fiber approval: {{date}}` | `موافقة HLC: {{date}}` → `موافقة الألياف الضوئية: {{date}}` |
| `registers.hlc_pr_missing` | `No approved HLC purchase request in Procurement for this site yet.` → `No approved optical fiber purchase request in Procurement for this site yet.` | `لا يوجد بعد طلب شراء HLC معتمد في المشتريات لهذا الموقع.` → `لا يوجد بعد طلب شراء ألياف ضوئية معتمد في المشتريات لهذا الموقع.` |
| `registers.hlc_pr_not_approved` | `HLC has not approved it yet.` → `The optical fiber team has not approved it yet.` | `لم توافق HLC عليه بعد.` → `لم يوافق فريق الألياف الضوئية عليه بعد.` |
| `registers.hlc_pr_title` | `HLC purchase request` → `Optical fiber purchase request` | `طلب شراء HLC` → `طلب شراء الألياف الضوئية` |
| `registers.owner_gecol` | `The GECOL team enters its own purchase request and the power steps here, one row per site.` → `The grid power team enters its own purchase request and the grid power steps here, one row per site.` | `يُدخل فريق الجيكول طلب الشراء الخاص به وخطوات الكهرباء هنا، صف واحد لكل موقع.` → `يُدخل فريق الشبكة الكهربائية طلب الشراء الخاص به وخطوات الشبكة الكهربائية هنا، صف واحد لكل موقع.` |
| `registers.owner_hlc` | `The HLC Fiber Team enters the fiber execution here, one row per site: link received, installation, TX link test and in service. The HLC purchase request is entered in Procurement (scope HLC).` → `The optical fiber team enters the optical fiber execution here, one row per site: link received, installation, TX link test and in service. The optical fiber purchase request is entered in Procurement (optical fiber scope).` | `يُدخل فريق ألياف HLC هنا تنفيذ الألياف، صف واحد لكل موقع: استلام الوصلة والتركيب وفحص وصلة TX ودخول الخدمة. ويُدخل طلب شراء HLC في المشتريات (النطاق HLC).` → `يُدخل فريق الألياف الضوئية هنا تنفيذ الألياف الضوئية، صف واحد لكل موقع: استلام الوصلة والتركيب وفحص وصلة TX ودخول الخدمة. ويُدخل طلب شراء الألياف الضوئية في المشتريات (نطاق الألياف الضوئية).` |
| `registers.owner_procurement` | `Procurement enters the purchase requests here. The HLC Fiber Team enters the HLC purchase requests here too (scope HLC). The GECOL team enters its request in the GECOL register.` → `Procurement enters the purchase requests here. The optical fiber team enters the optical fiber purchase requests here too (optical fiber scope). The grid power team enters its request in the grid power register.` | `تُدخل المشتريات هنا طلبات الشراء. ويُدخل فريق ألياف HLC هنا أيضاً طلبات شراء HLC (النطاق HLC). أما فريق الجيكول فيُدخل طلبه في سجل الجيكول.` → `تُدخل المشتريات هنا طلبات الشراء. ويُدخل فريق الألياف الضوئية هنا أيضاً طلبات شراء الألياف الضوئية (نطاق الألياف الضوئية). أما فريق الشبكة الكهربائية فيُدخل طلبه في سجل الشبكة الكهربائية.` |
| `registers.scope_hlc_only` | `You may enter scope HLC only (HLC Fiber Team).` → `You may enter the optical fiber scope only (optical fiber team).` | `يمكنك إدخال النطاق HLC فقط (فريق ألياف HLC).` → `يمكنك إدخال نطاق الألياف الضوئية فقط (فريق الألياف الضوئية).` |
| `scopeFlags.cols.scope_gecol_power` | `GECOL power` → `Grid power` | `كهرباء الشركة العامة` → `الشبكة الكهربائية` |
| `scopeFlags.cols.scope_hlc_fiber` | `HLC fiber` → `Optical fiber` | `ألياف HLC` → `الألياف الضوئية` |
| `scopeFlags.sysdef.gecol` | `GECOL power` → `Grid power` | `كهرباء الشركة العامة` → `الشبكة الكهربائية` |
| `scopeFlags.sysdef.hlc` | `HLC fiber` → `Optical fiber` | `ألياف HLC` → `الألياف الضوئية` |
| `settings.section_data_counts` | `GECOL / HLC counts` → `Grid power / optical fiber counts` | `أعداد GECOL / HLC` → `أعداد الشبكة الكهربائية / الألياف الضوئية` |
| `settings.section_registers_gecol` | `GECOL order warnings` → `Grid power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الشبكة الكهربائية` |
| `settings.tab_gecol-order` | `GECOL order warnings` → `Grid power order warnings` | `تنبيهات ترتيب GECOL` → `تنبيهات ترتيب الشبكة الكهربائية` |
| `slaSet.end_gecol_installation_finish` | `GECOL installation finish` → `Grid power installation finish` | `انتهاء تركيب GECOL` → `انتهاء تركيب الشبكة الكهربائية` |
| `slaSet.end_hlc_in_service_date` | `HLC in-service date` → `Optical fiber in-service date` | `تاريخ تشغيل HLC` → `تاريخ تشغيل الألياف الضوئية` |
| `slaSet.end_hlc_installation_date` | `HLC installation date` → `Optical fiber installation date` | `تاريخ تركيب HLC` → `تاريخ تركيب الألياف الضوئية` |

| `dash.kpis.power` | `Power readiness` → `Grid power readiness` | `جاهزية الكهرباء` → `جاهزية الشبكة الكهربائية` |
| `dash.kpis.fiber` | `Fiber readiness` → `Optical fiber readiness` | `جاهزية الألياف` → `جاهزية الألياف الضوئية` |
| `dash.ops.readiness_hint` | `The sites waiting on power or fiber, aged since the request. Read only.` → `The sites waiting on grid power or optical fiber, aged since the request. Read only.` | `المواقع المنتظرة للكهرباء أو الألياف، معمّرة منذ تاريخ الطلب. للقراءة فقط.` → `المواقع المنتظرة للشبكة الكهربائية أو الألياف الضوئية، معمّرة منذ تاريخ الطلب. للقراءة فقط.` |
| `dash.ops.civil_ready_no_power` | `Civilly ready, no power` → `Civilly ready, no grid power` | — |
| `dash.ops.waiting_power` | `Waiting for power` → `Waiting for grid power` | `بانتظار الكهرباء` → `بانتظار الشبكة الكهربائية` |
| `dash.ops.waiting_fiber` | `Waiting for fiber` → `Waiting for optical fiber` | `بانتظار الألياف` → `بانتظار الألياف الضوئية` |

## OpenAPI descriptions changed (21 lines)

Pure-prose descriptions only. Each of the 21 lines changed against the base is a description or summary whose wording changed to Grid power / Optical fiber; the surrounding schema, path, operation id, enum and example are untouched. Other pure-prose power/fiber wording elsewhere in the contract, and the generated schema comments, are not changed by this package and remain for the later identifier-rename carrier in the merge sequence.

- `procurement_entity_ids` (scope HLC → optical optical fiber scope).
- Duplicate check for Procurement and the grid power register (`pr_no`).
- Duplicate-record note: the grid power and optical fiber registers have one per site.
- Matrix-row note: its L1 enters the optical fiber purchase requests.
- SLA end events: the grid power installation finish (C-2) and the optical fiber installation date (C-4).
- Historical load sheet list: Grid power, Optical fiber (two places: the import description and the 0.15.11 note).
- Scope list note: the optical fiber scope is entered by the optical fiber team.
- Procurement contractor: grid power and optical fiber records only; optical fiber company; `external_party` of a grid power or optical fiber record.
- Purchase-request check: optical fiber records only; every optical fiber request of the site.
- Purchase-request completion: an optical optical fiber approval date; the latest optical fiber approval date.
- Dashboard readiness: grid power and optical fiber readiness; the readiness of one utility (grid power or optical fiber).
- Dashboard readiness parts: grid power only / optical fiber only (four fields).
- Link fallback: the optical fiber register keeps it.
- Derived-contractor seed note: the grid power and optical fiber contractor from Procurement.
- Order warnings: grid power register date fields; the grid power team confirms it; grid power order warnings (settings endpoint summaries and description).
- Contractor pick: companies a Procurement, grid power or optical fiber record can name.
- Versioning: grid power and optical fiber — a new request is a new version of the site's record.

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

`pmis/apps/web/src/i18n/noLegacyPartyNames.test.ts` asserts that no locale VALUE (keys excluded) contains an old party name — including either Arabic company name, الفايبر and كهرباء الشركة العامة — in either language. It runs inside the existing web unit tests, so no CI wiring is needed. If a later change reintroduces an old name in wording, the test fails.

## Gap: the ADDs table

The package was specified against an ADDs table (the source of the 107 PRs) that this build could not obtain — the source is blocked from it. The work therefore covers the live main wording surface instead: every locale value naming the two registers, teams, scopes or parties (161 changed against the base: 81 English, 80 Arabic; zero old-name hits left in values, verified by a full value scan) and the 21 pure-prose OpenAPI description lines changed against the base. If the ADDs table becomes available, it should be checked against this record: anything in it that is not listed here is still owed.
