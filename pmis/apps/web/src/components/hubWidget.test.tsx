import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DATA_HUB_IDS, FINANCE_HUB_IDS, HubGrid, HubWidget, anyHubWidget, type HubWidgetDef } from './HubWidget';

describe('hub definition (LH-8)', () => {
  const defs: HubWidgetDef[] = [
    { id: 'a', enabled: true, render: () => <HubWidget ids={DATA_HUB_IDS} id="a" icon="link" title="A" badge={3} link={{ to: '/x', label: 'more' }}>x</HubWidget> },
    { id: 'b', enabled: false, render: () => <HubWidget ids={FINANCE_HUB_IDS} id="b" icon="link" title="B">y</HubWidget> },
    { id: 'c', enabled: true, render: () => <HubWidget ids={FINANCE_HUB_IDS} id="c" icon="link" title="C" badge={2}>z</HubWidget> },
  ];
  it('draws only enabled widgets, each hub with its own test ids', () => {
    render(<MemoryRouter><HubGrid defs={defs} surface="data_hub" /></MemoryRouter>);
    expect(screen.getByTestId('hub-widget-a')).toBeTruthy();
    expect(screen.getByTestId('hub-badge-a').textContent).toBe('3');
    expect(screen.getByTestId('hub-more-a')).toBeTruthy();
    expect(screen.queryByTestId('fh-card-b')).toBeNull();
    expect(screen.getByTestId('fh-card-c')).toBeTruthy();
    expect(screen.queryByTestId('fh-badge-c')).toBeNull();
  });
  it('anyHubWidget is false when all are hidden', () => {
    expect(anyHubWidget(defs)).toBe(true);
    expect(anyHubWidget(defs.map((d) => ({ ...d, enabled: false })))).toBe(false);
  });
});
