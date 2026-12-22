import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button, StatusChip, Toolbar } from '.';

describe('DS-4 stage 1 primitives', () => {
  it('Button wraps the existing classes and defaults to type button', () => {
    render(<><Button>a</Button><Button priority="primary" size="sm">b</Button><Button priority="danger">c</Button></>);
    expect(screen.getByText('a').className).toBe('btn min-h-10 px-4');
    expect(screen.getByText('a')).toHaveAttribute('type', 'button');
    expect(screen.getByText('b').className).toBe('btn btn-primary min-h-8 px-4 text-xs');
    expect(screen.getByText('c').className).toBe('btn btn-danger min-h-10 px-4');
  });
  it('StatusChip uses the status tokens', () => {
    render(<StatusChip tone="late">x</StatusChip>);
    expect(screen.getByText('x').className).toBe('chip bg-lateBg text-lateInk');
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

describe('DS-1 page chrome', () => {
  it('the toolbar carries the one-size class', () => {
    render(<Toolbar label="x"><Button>a</Button></Toolbar>);
    expect(screen.getByRole('toolbar')).toHaveClass('toolbar-one-size');
  });
});
