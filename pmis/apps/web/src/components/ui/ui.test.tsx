import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Button, StatusChip, Toolbar } from '.';

describe('DS-4 stage 1 primitives', () => {
  it('Button wraps the existing classes and defaults to type button', () => {
    render(<><Button>a</Button><Button priority="primary" size="sm">b</Button><Button priority="danger">c</Button></>);
    expect(screen.getByText('a').className).toBe('btn');
    expect(screen.getByText('a')).toHaveAttribute('type', 'button');
    expect(screen.getByText('b').className).toBe('btn btn-primary px-2 py-1 text-xs');
    expect(screen.getByText('c').className).toBe('btn btn-danger');
  });
  it('StatusChip uses the status tokens', () => {
    render(<StatusChip tone="late">x</StatusChip>);
    expect(screen.getByText('x').className).toBe('chip bg-lateBg text-lateInk');
  });
  it('StatusChip covers the extra palettes', () => {
    render(<><StatusChip tone="accent">a</StatusChip><StatusChip tone="mute">m</StatusChip><StatusChip tone="ok">o</StatusChip><StatusChip tone="warn">w</StatusChip><StatusChip tone="danger">d</StatusChip></>);
    expect(screen.getByText('a').className).toBe('chip bg-accentSoft text-accentText');
    expect(screen.getByText('m').className).toBe('chip bg-card2 text-mute');
    expect(screen.getByText('o').className).toBe('chip bg-okSoft text-okText');
    expect(screen.getByText('w').className).toBe('chip bg-warnSoft text-warnText');
    expect(screen.getByText('d').className).toBe('chip bg-dangerSoft text-dangerText');
  });
  it('Button accent priority keeps the accent classes', () => {
    render(<Button priority="accent">acc</Button>);
    expect(screen.getByText('acc').className).toBe('btn btn-accent');
  });
  it('StatusChip renders a router link or an anchor with the same chip classes', () => {
    render(<MemoryRouter><StatusChip tone="late" to="/x" data-testid="c1">l</StatusChip><StatusChip tone="wait" href="https://example.com" data-testid="c2">a</StatusChip></MemoryRouter>);
    expect(screen.getByTestId('c1').tagName).toBe('A');
    expect(screen.getByTestId('c1')).toHaveAttribute('href', '/x');
    expect(screen.getByTestId('c1').className).toBe('chip bg-lateBg text-lateInk');
    expect(screen.getByTestId('c2')).toHaveAttribute('href', 'https://example.com');
    expect(screen.getByTestId('c2')).toHaveAttribute('data-tone', 'wait');
  });
  it('Button renders a router link or an anchor with the same classes', () => {
    render(<MemoryRouter><Button to="/somewhere" className="ms-auto">l</Button><Button href="https://example.com" priority="ghost">e</Button></MemoryRouter>);
    const l = screen.getByText('l');
    expect(l.tagName).toBe('A');
    expect(l.className).toBe('btn ms-auto');
    expect(l).toHaveAttribute('href', '/somewhere');
    const e = screen.getByText('e');
    expect(e.tagName).toBe('A');
    expect(e.className).toBe('btn btn-ghost');
    expect(e).toHaveAttribute('href', 'https://example.com');
  });
  it('Toolbar is a labelled toolbar with the end slot, and warns on two primaries', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Toolbar label="Actions" end={<span>end</span>}><Button priority="primary">1</Button><Button priority="primary">2</Button></Toolbar>);
    expect(screen.getByRole('toolbar', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getByText('end').parentElement?.className).toContain('ms-auto');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
