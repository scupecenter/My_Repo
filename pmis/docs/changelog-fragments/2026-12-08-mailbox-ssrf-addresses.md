## Mailbox SSRF guard: every written form of a private address (P-L1)

## العربية

### أمان
- حارس عناوين خوادم البريد في صندوق البريد يستخدم الآن محلّل العناوين نفسه المستخدم في حارس الويب هوك (isBlockedAddress). صار يرفض ::ffff:7f00:1 وعناوين NAT64 و6to4 وأي صيغة تحمل IPv4 خاصاً أو حلقياً، وأي نص غير صالح.
