// Pre-first-paint locale + theme (UI/UX item 140): index.html ships lang="en" dir="ltr" and no
// data-theme, so without this an Arabic or dark-mode user sees an English/LTR/light flash until
// main.tsx runs applyLocale/applyTheme. This file is loaded synchronously from <head> (an external
// same-origin script, so the production CSP script-src 'self' allows it; an inline script would be
// blocked). It only mirrors the saved choices of src/i18n/index.ts: workspace.locale, workspace.theme and
// workspace.theme.system ('1' = follow the device). It writes nothing to storage.
(function () {
  try {
    var root = document.documentElement;
    var locale = localStorage.getItem('workspace.locale') === 'ar' ? 'ar' : 'en';
    root.lang = locale;
    root.dir = locale === 'ar' ? 'rtl' : 'ltr';
    var dark = localStorage.getItem('workspace.theme.system') === '1'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : localStorage.getItem('workspace.theme') === 'dark';
    if (dark) root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
  } catch (e) { /* storage blocked: the defaults in index.html stand, main.tsx still applies */ }
})();
