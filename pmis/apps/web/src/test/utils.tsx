import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import '@/i18n';
import { applyLocale } from '@/i18n';
import { StepUpProvider } from '@/components/StepUp';
import { UnsavedGuardProvider } from '@/lib/unsavedGuard';
import { ToastProvider } from '@/components/Toast';
import { api, setCsrfToken } from '@/api/client';

export async function signIn(account: 'pm' | 'engineer' | 'reviewer' | 'auditor' | 'newbie' | 'pending' | 'guest' = 'pm') {
  await api.post('/__mock/signin', { body: { account } });
  const s = await api.get<{ csrf_token: string }>('/auth/session');
  setCsrfToken(s.csrf_token);
}

export function renderApp(ui: ReactElement, { route = '/', locale = 'en' as 'en' | 'ar' } = {}) {
  void applyLocale(locale);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[route]} useTransitions={false}><ToastProvider><StepUpProvider><UnsavedGuardProvider>{ui}</UnsavedGuardProvider></StepUpProvider></ToastProvider></MemoryRouter></QueryClientProvider>,
  ) };
}

/** Opens the unified filter ("+ Filter") and picks one field of its dropdown (the field key, or the key of a page extra such as `late`). */
export async function pickFilterField(u: UserEvent, key: string) {
  await u.click(await screen.findByTestId('filter-add')); // rendered once the field catalog has loaded
  await u.click(await screen.findByTestId(`filter-field-${key}`));
}

/** Picks from a ui Select (Radix) the way selectOptions picked from the
 *  native element it replaced: by value, by option index, by accessible
 *  name, or the first non-empty option. A multiple listbox is toggled to
 *  exactly the requested set. */
export type SelectPick = string | string[] | number | { name: string | RegExp } | { firstNonEmpty: true };
export type PickUser = { click: (el: Element) => Promise<unknown>; keyboard: (text: string) => Promise<unknown> };
export async function pickSelect(u: PickUser, el: HTMLElement, pick: SelectPick) {
  const values = Array.isArray(pick) ? pick : null;
  if (el.getAttribute('aria-multiselectable') === 'true') {
    const wanted = new Set(values ?? [pick as string]);
    for (const opt of Array.from(el.querySelectorAll<HTMLElement>('[role="option"]'))) {
      const v = opt.getAttribute('data-value') ?? '';
      if (wanted.has(v) !== (opt.getAttribute('aria-selected') === 'true')) await u.click(opt);
    }
    return;
  }
  await u.click(el);
  const opts = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
  let target: HTMLElement | undefined;
  if (typeof pick === 'number') target = opts[pick];
  else if (typeof pick === 'string') target = opts.find((o) => o.getAttribute('data-value') === pick) ?? opts.find((o) => (o.textContent ?? '').trim() === pick);
  else if (values) target = opts.find((o) => o.getAttribute('data-value') === values[0]);
  else if ('firstNonEmpty' in pick) target = opts.find((o) => (o.getAttribute('data-value') ?? '') !== '');
  else if ('name' in pick) {
    const name = pick.name;
    target = opts.find((o) => {
      const text = (o.textContent ?? '').trim();
      return typeof name === 'string' ? text === name : name.test(text);
    });
  }
  if (!target) {
    throw new Error(`pickSelect: no option ${JSON.stringify(pick)} among [${opts.map((o) => `${o.getAttribute('data-value')}=${(o.textContent ?? '').trim()}`).join(', ')}]`);
  }
  await u.click(target);
}

/** Opens a ui Select, reads its options (value + label), closes it again. */
export async function readSelectOptions(u: PickUser, el: HTMLElement): Promise<{ value: string; label: string }[]> {
  if (el.getAttribute('aria-multiselectable') === 'true') {
    return Array.from(el.querySelectorAll<HTMLElement>('[role="option"]')).map((o) => ({
      value: o.getAttribute('data-value') ?? '', label: (o.textContent ?? '').trim(),
    }));
  }
  await u.click(el);
  const out = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).map((o) => ({
    value: o.getAttribute('data-value') ?? '', label: (o.textContent ?? '').trim(),
  }));
  await u.keyboard('{Escape}');
  return out;
}

/** Whether a ui Select offers an option with this accessible name. */
export async function selectHasOption(u: PickUser, el: HTMLElement, name: string | RegExp): Promise<boolean> {
  const opts = await readSelectOptions(u, el);
  return opts.some((o) => (typeof name === 'string' ? o.label === name : name.test(o.label)));
}
