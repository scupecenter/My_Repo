// Pre-paint: apply this browser's saved language, theme, design and
// appearance before the first frame, so an Arabic or dark user never sees
// the English/light default flash while the bundle loads. The values are
// the same localStorage keys main.tsx applies again on boot; unknown
// values are ignored (the defaults stay). Loaded as a blocking classic
// script from index.html, before the module bundle and its CSS.
(function () {
  try {
    var el = document.documentElement;
    var lang = localStorage.getItem('sham.locale') === 'ar' ? 'ar' : 'en';
    el.lang = lang;
    el.dir = lang === 'ar' ? 'rtl' : 'ltr';
    var dark = localStorage.getItem('sham.theme.system') === '1'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : localStorage.getItem('sham.theme') === 'dark';
    if (dark) el.setAttribute('data-theme', 'dark');
    var brand = localStorage.getItem('sham.brand') || localStorage.getItem('pmis.brand');
    if (brand === 'primer') brand = 'carbon';
    if (brand === 'sham') brand = 'sapphire';
    if (['sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon'].indexOf(brand) >= 0) el.setAttribute('data-brand', brand);
    var appearance = JSON.parse(localStorage.getItem('sham.appearance') || '{}');
    var dims = { density: 1, font_scale: 1, radius: 1, icon_style: 1, menu_style: 1, accent: 1, contrast: 1, inbox_panel: 1, inbox_anchor: 1, more_menu: 1, settings_mode: 1 };
    for (var k in dims) {
      var v = appearance[k];
      if (typeof v === 'string' && /^[a-z_]+$/.test(v) && v !== 'standard' && v !== 'default') el.setAttribute('data-ui-' + k.replace('_', '-'), v);
    }
  } catch (e) { /* storage blocked: the bundle applies the defaults */ }
})();
