EN: Move the new-device code, passkeys and WebAuthn services from security/ to auth/, where sign-in and the second step already live, so auth no longer imports security and the security settings controllers read auth in one direction; one owner, one direction, no behaviour change.

AR:
نقل خدمات رمز الجهاز الجديد ومفاتيح المرور وWebAuthn من security/ إلى auth/ حيث يعيش تسجيل الدخول والخطوة الثانية أصلًا، لكي لا تستورد المصادقة الأمن وتقرأ متحكمات إعدادات الأمن المصادقة في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
