import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { CoordinatesEditor, coordinateIssue, parseCoordinatePair } from './CoordinatesEditor';

describe('coordinates editor of a site', () => {
  it('reads a pasted pair and checks the two values together', () => {
    expect(parseCoordinatePair('32.887, 13.191')).toEqual([32.887, 13.191]);
    expect(parseCoordinatePair('32.887 13.191')).toEqual([32.887, 13.191]);
    expect(parseCoordinatePair('32.887')).toBeNull();
    expect(parseCoordinatePair('a, b')).toBeNull();
    expect(coordinateIssue('', '')).toBeNull();
    expect(coordinateIssue('32.887', '')).toBe('pair');
    expect(coordinateIssue('x', '13')).toBe('number');
    expect(coordinateIssue('95', '13')).toBe('range');
    expect(coordinateIssue('10', '13')).toBe('outside');
    expect(coordinateIssue('32.887', '13.191')).toBeNull();
  });

  it('fills both inputs from one pasted pair, warns outside the map area, and offers a map link for a good point', async () => {
    const u = userEvent.setup();
    function Host() {
      const [lat, setLat] = useState('');
      const [lon, setLon] = useState('');
      return (
        <div>
          <span data-testid="out">{lat}|{lon}</span>
          <CoordinatesEditor lat={lat} lon={lon} onChange={(a, b) => { setLat(a); setLon(b); }} testid="t" />
        </div>
      );
    }
    renderApp(<Host />);
    await u.click(await screen.findByTestId('t-coords-paste'));
    await u.paste('32.887, 13.191');
    expect(screen.getByTestId('out')).toHaveTextContent('32.887|13.191');
    expect(screen.queryByTestId('t-coords-issue')).toBeNull();
    expect(screen.getByTestId('t-coords-map')).toHaveAttribute('href', expect.stringContaining('mlat=32.887'));
    await u.click(screen.getByTestId('t-coords-paste'));
    await u.paste('10, 13');
    expect(screen.getByTestId('t-coords-issue')).toHaveAttribute('data-issue', 'outside');
  });
});
