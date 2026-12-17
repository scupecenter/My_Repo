EN: Add the UserMailPort contract in common/ and bind it to MailService, so password reset queues its mail through the lower common contract instead of importing the mail module; one owner, one direction, no behaviour change.

AR:
إضافة عقد UserMailPort في common/ وربطه بـMailService لكي تضع إعادة تعيين كلمة المرور بريدها في الطابور عبر عقد common الأدنى بدل استيراد وحدة البريد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
