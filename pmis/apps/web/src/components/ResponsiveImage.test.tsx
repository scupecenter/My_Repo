import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResponsiveImage } from './ResponsiveImage';

describe('ResponsiveImage', () => {
  it('offers AVIF then WebP with sizes, and the original as fallback img', () => {
    const { container } = render(
      <ResponsiveImage src="/img/site-{w}.{format}" alt="Site" width={960} height={540} testid="ri" />,
    );
    const sources = [...container.querySelectorAll('source')];
    expect(sources.map((s) => s.getAttribute('type'))).toEqual(['image/avif', 'image/webp']);
    expect(sources[0].getAttribute('srcset')).toContain('/img/site-320.avif 320w');
    expect(sources[0].getAttribute('srcset')).toContain('/img/site-1280.avif 1280w');
    expect(sources[1].getAttribute('srcset')).toContain('/img/site-640.webp 640w');
    const img = screen.getByTestId('ri');
    expect(img.getAttribute('src')).toBe('/img/site-960.jpg');
    expect(img.getAttribute('width')).toBe('960');
    expect(img.getAttribute('height')).toBe('540');
    expect(img.getAttribute('sizes')).toBeTruthy();
  });

  it('non-critical images are lazy; critical images are never lazy', () => {
    render(<>
      <ResponsiveImage src="/a.jpg" alt="A" testid="lazy-img" />
      <ResponsiveImage src="/logo.png" alt="Logo" critical testid="critical-img" />
    </>);
    expect(screen.getByTestId('lazy-img').getAttribute('loading')).toBe('lazy');
    expect(screen.getByTestId('lazy-img').getAttribute('decoding')).toBe('async');
    expect(screen.getByTestId('critical-img').getAttribute('loading')).toBe('eager');
    expect(screen.getByTestId('critical-img').getAttribute('decoding')).toBe('sync');
    expect(screen.getByTestId('critical-img').getAttribute('fetchpriority')).toBe('high');
    expect(screen.getByTestId('lazy-img').getAttribute('fetchpriority')).toBe('auto');
  });

  it('falls back once when the original fails, without inventing variant URLs', () => {
    const { container } = render(
      <ResponsiveImage src="/missing.jpg" fallbackSrc="/placeholder.jpg" alt="X" testid="fb-img" />,
    );
    expect(container.querySelectorAll('source')).toHaveLength(0);
    const img = screen.getByTestId('fb-img');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe('/placeholder.jpg');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe('/placeholder.jpg');
  });

  it('drops the picture sources when a variant fails, so the fallback actually shows', () => {
    const { container } = render(
      <ResponsiveImage src="/img/site-{w}.{format}" fallbackSrc="/placeholder.jpg" alt="Site" width={960} height={540} testid="fb2-img" />,
    );
    expect(container.querySelectorAll('source')).toHaveLength(2);
    fireEvent.error(screen.getByTestId('fb2-img'));
    expect(container.querySelectorAll('source')).toHaveLength(0);
    expect(screen.getByTestId('fb2-img').getAttribute('src')).toBe('/placeholder.jpg');
  });
});
