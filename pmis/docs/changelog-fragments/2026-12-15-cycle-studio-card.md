EN: Break the StudioColumns -> StudioForms -> StudioColumns dependency cycle by moving the StudioCard shell unchanged into studio/StudioCard.tsx; StudioForms re-exports it and StudioColumns imports the leaf directly. No behaviour change.

AR:
كسر دورة الاعتماد بين أعمدة الاستوديو ونماذجه بنقل بطاقة الاستوديو دون تغيير إلى وحدة مستقلة، مع بقاء إعادة التصدير كما هي. لا تغيير في السلوك.
