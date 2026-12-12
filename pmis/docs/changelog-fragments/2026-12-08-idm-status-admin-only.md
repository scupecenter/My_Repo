## idm_set_user_status: administrators only (P-L19)

## العربية

### أمان
- باب idm_set_user_status لم يعد يقبل مدير سجل الموظفين (people_staff_can_admin)، وعاد لمن يملك users.edit فقط (الترحيل 9130).
- تعطيل الحساب المرتبط عند إلغاء تفعيل موظف انتقل إلى باب ضيق مستقل staff_registry_disable_user بنفس القيود: مدير السجل، تأكيد الهوية، صف سجل غير نشط، ولا يعدّل حسابه هو.
