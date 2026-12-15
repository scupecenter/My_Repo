EN: Move the image geo reader, EXIF reader, thumbnails and the media-geo record/write helpers into common/ so documents no longer imports media, while media uses the same shared helpers in one direction; one owner, one direction, no behaviour change.

AR:
نقل قارئ موقع الصورة وقارئ EXIF والصور المصغرة ومساعدات تسجيل وكتابة موقع الوسائط إلى common/ لكي لا تستورد المستندات الوسائط، مع استخدام الوسائط المساعدات المشتركة نفسها في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
