# Site map on real map tiles (EN / AR)

## English walkthrough

The site map can draw real map tiles under the site pins. It is OFF by default, and the outline map stays until you turn it on.

1. The tiles come from your own server. The tile address is a path on this server, for example `/tiles/{z}/{x}/{y}.png`. Another website is not accepted, so no site or person is contacted by the map and nothing leaves your server.
2. The tiles can be built for you with one installer command (`install-map-tiles.sh`): it downloads the free OpenStreetMap data of the country once, draws roads, road names and towns for zoom 5 to 11 (about 100 MB) and keeps them on this server. Or put your own tiles on the server. For your own country or region, make an extract from OpenStreetMap data (for example with a tile renderer or a ready tile pack) as PNG files in folders `{z}/{x}/{y}.png`, and copy them to a folder such as `/srv/tiles`. Install with `TILES_DIR=/srv/tiles` so the web server serves `/tiles/`. Without `TILES_DIR` the installer adds nothing.
3. A System Admin opens Settings > Screens > Map, turns it on and sets the address, the smallest and largest zoom, the start position and zoom, and the credit line (the source of the map data, shown in the map corner). Every save needs a reason and is audited.
4. On Sites > Map a switch changes between the tiles and the outline map. Drag to move, use the wheel or the + and - buttons to zoom, arrow keys when the map has focus. A pin opens the same site drawer as before.
5. If the tiles cannot be loaded, the map shows a notice and the outline map is one click away. Respect the licence of the map data you use, and keep its credit line.

## الشرح بالعربية

يمكن لخريطة المواقع أن ترسم بلاطات خريطة حقيقية تحت دبابيس المواقع. الميزة متوقفة افتراضيًا وتبقى خريطة المخطط حتى تشغّلها.

1. البلاطات تأتي من خادمك أنت. عنوان البلاطات مسار على هذا الخادم مثل `/tiles/{z}/{x}/{y}.png`. لا يُقبل موقع آخر، فلا تتصل الخريطة بأي جهة ولا يخرج شيء من خادمك.
2. يمكن بناء البلاطات بأمر تثبيت واحد (`install-map-tiles.sh`): ينزّل بيانات OpenStreetMap المجانية للبلاد مرة واحدة ويرسم الطرق وأسماءها والمدن لمستويات التكبير 5 إلى 11 (نحو 100 ميغابايت) ويحتفظ بها على هذا الخادم. أو ضع بلاطاتك أنت على الخادم. لبلدك أو منطقتك اصنع مقتطفًا من بيانات OpenStreetMap بملفات PNG في مجلدات `{z}/{x}/{y}.png` وانسخها إلى مجلد مثل `/srv/tiles`. ثبّت مع `TILES_DIR=/srv/tiles` ليقدّم خادم الويب `/tiles/`. بدون `TILES_DIR` لا يضيف المثبّت شيئًا.
3. يفتح مدير النظام الإعدادات > الشاشات > الخريطة، يشغّلها ويحدد العنوان وأصغر وأكبر تكبير وموضع البداية وتكبيرها وسطر العزو (مصدر بيانات الخريطة، يظهر في زاوية الخريطة). كل حفظ يتطلب سببًا ويُسجَّل في المراجعة.
4. في المواقع > الخريطة مفتاح للتبديل بين البلاطات وخريطة المخطط. اسحب للتحريك واستخدم العجلة أو زرّي + و- للتكبير، والأسهم عند التركيز على الخريطة. يفتح الدبوس نفس درج الموقع.
5. إن تعذّر تحميل البلاطات تعرض الخريطة تنبيهًا وتبقى خريطة المخطط بنقرة واحدة. التزم برخصة بيانات الخريطة التي تستعملها واحتفظ بسطر العزو.

## Google Maps as a second map (EN / AR)

### English

Google Maps can be switched on next to the local map. Nothing is removed: the outline map and the local tiles above stay as they are, and both can be on at the same time. Off by default.

1. A System Admin opens Settings > Screens > Map > Google Maps and turns it on. The key is not typed there: the owner adds it once to the server (`GOOGLE_MAPS_API_KEY` in the server settings file, through a private link) and restarts the API. The screen says whether a key is set. Without a key the Google options stay hidden.
2. Features, each with its own switch: address search and address from a point, place suggestions while typing, road routing, the Google road map, the satellite layer, the Street View link, click to pin. A two-letter country (for example LY) puts results near it first.
3. Budget: choose the free monthly credit or a paid account, set a monthly cap per feature (0 = no cap), a warning percent and the hard stop. The screen shows the use this month and flags a feature near or at its cap. The count is kept by the server since it started, so also set the same quotas in Google Cloud. The free monthly calls (global USD price list) are shown in the help text; prices change, check the Google page.
4. Sites > Map: a base picker lists the outline map, the local tiles (when on), the Google road map and the Google satellite. The setting "Shown first" decides the first base when both are on. Click an empty spot to drop a pin: it shows the coordinates, an address on request and a Street View link, and can copy the coordinates. Nothing is saved.
5. Route planner: with road routing on, "Road route" shows the distance and time by road for the stops and draws the line on the map. The straight-line figure stays.
6. Site edit (admin): "Find on Google Maps" suggests places while typing, then fills the coordinates (and the address when it is empty). Nothing is saved until the form is saved with its reason.
7. Everything goes through this server. The browser never contacts Google and never sees the key. Google asks for its credit line, which shows in the map corner.

### بالعربية

يمكن تشغيل خرائط Google بجانب الخريطة المحلية. لا يُحذف شيء: تبقى خريطة المخطط والبلاطات المحلية كما هي، ويمكن تشغيل الاثنين معًا. متوقفة افتراضيًا.

1. يفتح مدير النظام الإعدادات > الشاشات > الخريطة > خرائط Google ويشغّلها. لا يُكتب المفتاح هناك: يضيفه المالك مرة واحدة إلى الخادم (`GOOGLE_MAPS_API_KEY` في ملف إعدادات الخادم عبر رابط خاص) ثم يعيد تشغيل الـ API. تُظهر الشاشة هل المفتاح موجود. بدون مفتاح تبقى خيارات Google مخفية.
2. الميزات ولكل منها مفتاح تشغيل: البحث عن عنوان وعنوان من نقطة، اقتراحات الأماكن أثناء الكتابة، مسار الطرق، خريطة Google للطرق، طبقة الأقمار الصناعية، رابط Street View، النقر للتثبيت. بلد من حرفين (مثل LY) يقدّم النتائج القريبة منه.
3. الميزانية: اختر الرصيد الشهري المجاني أو حسابًا مدفوعًا، وحدًّا شهريًا لكل ميزة (0 = بلا حد) ونسبة تنبيه وإيقافًا صارمًا. تعرض الشاشة الاستخدام هذا الشهر وتنبّه إلى ميزة قريبة من حدّها أو بلغته. يحتفظ الخادم بالعدّ منذ بدء تشغيله، فاضبط الحصص نفسها في Google Cloud أيضًا. الطلبات الشهرية المجانية (قائمة الأسعار العالمية بالدولار) في نص المساعدة؛ الأسعار تتغير فراجع صفحة Google.
4. المواقع > الخريطة: قائمة خلفيات تضم خريطة المخطط والبلاطات المحلية (عند تشغيلها) وخريطة Google للطرق وأقمار Google. خيار "يظهر أولًا" يحدد الخلفية الأولى عند تشغيل الاثنين. انقر مكانًا فارغًا لتضع دبوسًا: يعرض الإحداثيات وعنوانًا عند الطلب ورابط Street View ويمكن نسخ الإحداثيات. لا يُحفظ شيء.
5. مخطط المسار: مع تشغيل مسار الطرق يعرض "مسار الطريق" المسافة والزمن بالطريق للمحطات ويرسم الخط على الخريطة. يبقى رقم الخط المستقيم.
6. تعديل الموقع (للمدير): "ابحث في خرائط Google" يقترح أماكن أثناء الكتابة ثم يملأ الإحداثيات (والعنوان إن كان فارغًا). لا يُحفظ شيء حتى يُحفظ النموذج مع سببه.
7. كل شيء يمر عبر هذا الخادم. لا يتصل المتصفح بـ Google ولا يرى المفتاح. تطلب Google إظهار نسبة الخريطة إليها وتظهر في زاوية الخريطة.

Also: when place search is on, the new site form and the site identity change request offer "Find on Google Maps" (fills coordinates, and the address when empty; nothing saved until the form is saved), and the site identity shows a Street View link. / عند تشغيل البحث عن الأماكن يعرض نموذج الموقع الجديد وطلب تعديل هوية الموقع "ابحث في خرائط Google" (يملأ الإحداثيات والعنوان إن كان فارغًا ولا يُحفظ شيء قبل حفظ النموذج) كما تعرض هوية الموقع رابط Street View.
