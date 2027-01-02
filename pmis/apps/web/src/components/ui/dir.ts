/** Reading direction for Radix primitives: Radix takes an explicit `dir`, and the app
 *  sets it once on <html> (Arabic RTL / English LTR), so every primitive reads the
 *  same source instead of guessing from its own subtree. */
export function uiDir(): 'rtl' | 'ltr' {
  return typeof document !== 'undefined' && document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
}
