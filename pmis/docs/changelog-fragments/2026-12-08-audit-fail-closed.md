# Audit writes fail closed (migration 9127)

When writing the audit row fails, the change now fails with it, instead of committing without its audit
row and parking the row in a fallback table. Rows already parked stay replayable, and a replay now records
the person who made the original change as "on behalf of". No new permission, table or grant.

## العربية

عند فشل كتابة سجل التدقيق يفشل التغيير معه، بدلاً من اعتماد التغيير دون سجل التدقيق وإيداع السجل في
جدول احتياطي. تبقى السجلات المودعة سابقاً قابلة لإعادة التشغيل، وتسجّل إعادة التشغيل الآن من أجرى
التغيير الأصلي في حقل «نيابةً عن». لا صلاحية جديدة ولا جدول جديد ولا منح جديد.
