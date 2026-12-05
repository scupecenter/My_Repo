import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { StateChip } from './StateChip';
import { KIND_TONE, STATE_KINDS, SYSTEM_STATE_KIND, kindOfState } from '@/lib/stateKinds';

describe('FR-4 StateChip', () => {
  it('draws each of the seven kinds with its own tone pair', () => {
    for (const kind of STATE_KINDS) {
      const { unmount } = render(<StateChip kind={kind} label={`state ${kind}`} />);
      const el = screen.getByText(`state ${kind}`);
      for (const cls of KIND_TONE[kind].split(' ')) expect(el.className).toContain(cls);
      expect(el.dataset.kind).toBe(kind);
      unmount();
    }
  });
  it('a value colour wins over the kind tone', () => {
    render(<StateChip kind="done" label="done label" colour="#123456" />);
    const el = screen.getByText('done label');
    expect(el.style.background).toBeTruthy();
    expect(el.style.color).toBe('rgb(255, 255, 255)'); // jsdom reports an inline hex colour normalized to rgb()
  });
  it('the fixed table maps the record states and an unknown code is neutral', () => {
    expect(kindOfState('entry')).toBe('open');
    expect(kindOfState('in_review')).toBe('progress');
    expect(kindOfState('in_approval')).toBe('waiting');
    expect(kindOfState('approved')).toBe('done');
    expect(kindOfState('rejected')).toBe('rejected');
    expect(kindOfState('voided')).toBe('neutral');
    expect(kindOfState('not-a-state')).toBe('neutral');
    expect(Object.keys(SYSTEM_STATE_KIND)).toHaveLength(6);
  });
});
