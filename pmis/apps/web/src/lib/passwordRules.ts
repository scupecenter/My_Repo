/** The contract says `errors[]` "names the rule" without fixing the codes; map likely spellings to our message keys. */
export function ruleKey(code: string): string {
  const c = code.toLowerCase();
  if (/(^|_)(short|min|length)/.test(c)) return 'too_short';
  if (/long|max/.test(c)) return 'too_long';
  if (/breach|pwned|leaked/.test(c) && /unavailable/.test(c)) return 'breached_check_unavailable';
  if (/breach|pwned|leaked/.test(c)) return 'breached_password';
  if (/reuse|reused|history|previous/.test(c)) return 'reused_password';
  if (/current|same|equal/.test(c)) return 'same_as_current';
  if (/username/.test(c)) return 'contains_username';
  if (/contains_name|(^|_)name(_|$)/.test(c)) return 'contains_name';
  if (/strength|weak_strength/.test(c)) return 'weak_strength';
  if (/upper/.test(c)) return 'require_uppercase';
  if (/lower/.test(c)) return 'require_lowercase';
  if (/digit|number/.test(c)) return 'require_digit';
  if (/symbol|special|punct/.test(c)) return 'require_symbol';
  if (/email/.test(c)) return 'contains_email';
  if (/employee|(^|_)id(_|$)/.test(c)) return 'contains_employee_id';
  if (/phone/.test(c)) return 'contains_phone';
  if (/common|list|dictionary/.test(c)) return 'common_password';
  return 'weak';
}
