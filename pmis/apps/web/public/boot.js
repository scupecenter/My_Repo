// TEST2-20261218-26 (FE14): first-paint lang/dir/theme from the saved choice, before the app bundle
// loads, so an Arabic or dark-mode user does not flash English LTR light. Keys mirror src/i18n/index.ts
// (sham.locale, sham.theme, sham.theme.system); the app re-applies the same values on boot.
(function () {
  try {
    var locale = localStorage.getItem('sham.locale') === 'ar' ? 'ar' : 'en';
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    var dark = localStorage.getItem('sham.theme.system') === '1'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : localStorage.getItem('sham.theme') === 'dark';
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  } catch (e) { /* storage unavailable: the app defaults apply on boot */ }
})();
