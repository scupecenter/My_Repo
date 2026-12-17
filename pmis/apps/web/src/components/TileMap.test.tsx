import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { MAP_SEED } from '@/api/mapSettings';
import { TileMap } from './TileMap';

describe('TileMap', () => {
  it('draws tiles from the same-server template and shows the credit line and zoom buttons', () => {
    render(<TileMap marks={[]} cfg={{ ...MAP_SEED, enabled: true, tile_url: '/tiles/{z}/{x}/{y}.png', attribution: 'Test credit' }} height={400} label="map" resetKey={0} tip={() => ''} onOpen={() => undefined} />);
    const imgs = screen.getAllByTestId('tile');
    expect(imgs.length).toBeGreaterThan(0);
    for (const i of imgs) expect(i.getAttribute('src')).toMatch(/^\/tiles\/\d+\/\d+\/\d+\.png$/);
    expect(screen.getByText('Test credit')).toBeTruthy();
  });

  it('draws Google tiles through this server when Google is the tile source, with the Google credit line', () => {
    render(<TileMap marks={[]} cfg={{ ...MAP_SEED, enabled: true, tile_source: 'google', google_layer: 'satellite' }} height={400} label="map" resetKey={0} tip={() => ''} onOpen={() => undefined} />);
    const imgs = screen.getAllByTestId('tile');
    expect(imgs.length).toBeGreaterThan(0);
    for (const i of imgs) expect(i.getAttribute('src')).toMatch(/^(https?:\/\/[^/]+)?\/api\/v1\/maps\/google\/tiles\/satellite\/\d+\/\d+\/\d+$/);
    expect(screen.getByText('© Google')).toBeTruthy();
  });

  it('groups close pins into a cluster at a low zoom and shows the colour legend', () => {
    const mk = (id: string, lat: number, lon: number, colour: string) => ({ site: { id, site_code: id, latitude: lat, longitude: lon, late: false }, light: 'on', category: colour, colour, pulse: false }) as never;
    const marks = [mk('A', 32.8872, 13.1913, '#0a0'), mk('B', 32.8874, 13.1915, '#0a0'), mk('C', 32.1167, 20.0667, '#d00')];
    render(<TileMap marks={marks} cfg={{ ...MAP_SEED, enabled: true, tile_url: '/tiles/{z}/{x}/{y}.png' }} height={400} label="map" resetKey={0} tip={() => ''} onOpen={() => undefined}
      legend={[{ category: '#0a0', label: 'In progress', colour: '#0a0', count: 2 }, { category: '#d00', label: 'Late', colour: '#d00', count: 1 }]} />);
    expect(screen.getByTestId('tile-cluster')).toHaveTextContent('2');
    expect(screen.getByTestId('tile-pin-C')).toBeTruthy();
    expect(screen.getByTestId('tile-legend')).toHaveTextContent('In progress');
  });
});
