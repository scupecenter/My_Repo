EN: Move the per-request transaction interceptor from db/ to common/ so db no longer imports auth or common for it, while the interceptor keeps using DbService, step-up and the common request context in one direction; one owner, one direction, no behaviour change.

AR:
نقل معترض معاملة كل طلب من db/ إلى common/ لكي لا تستورد قاعدة البيانات المصادقة أو common لأجله، مع بقاء المعترض مستخدمًا DbService وstep-up وسياق الطلب المشترك في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
