## DS-4: accent buttons in components and non-security pages use Button accent priority (no migration)

The accent save, apply, add and submit buttons in shared components (announcement popup, batch edit bar, export dialog, freeze panel, saved views, site documents, bulk edit, company contacts and documents, and others) and in the non-security pages (messages, my work, approvals, warehouse, field, daily plan, delegation, departments, assignments, announcements, absence, link proposals, companies onboarding, employee ID, mail delivery and integrity logs) are now the DS-4 `Button` with the `accent` priority; the two accent router links (my work, approvals) use the `Button` link variant. Buttons that submit a form (company contacts and documents add, employee ID submit) keep `type="submit"`. Same test ids, labels and handlers. Security screens (two-factor, step-up, passkeys, enrolment and temporary-password dialogs, login and password pages, invite accept, profile, users, roles) were not touched. No data or permission change.

### قرارات
- أزرار الحفظ والإضافة والإرسال ذات اللون المميّز في المكوّنات المشتركة والصفحات غير الأمنية تستخدم مكوّن Button بأولوية accent، والرابطان بنمط الزر يستخدمان متغيّر الرابط.

### تعديل
- نفس معرّفات الاختبار ونفس المعالجات ونفس الشكل؛ أزرار إرسال النماذج تحتفظ بـ type="submit"؛ شاشات الأمان لم تُمَسّ؛ لا تغيير في البيانات أو الصلاحيات.
