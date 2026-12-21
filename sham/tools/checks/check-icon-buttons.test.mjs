import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findUnnamedIconButtons, countIconButtons } from './check-icon-buttons.mjs';

test('an unnamed icon-only button fails', () => {
  const src = '<button type="button" onClick={x}><Trash2 size={14} /></button>';
  assert.equal(findUnnamedIconButtons(src).length, 1);
  assert.equal(countIconButtons(src), 1);
});

test('aria-label, text and t() children pass', () => {
  assert.equal(findUnnamedIconButtons('<button aria-label={t("x")}><Trash2 /></button>').length, 0);
  assert.equal(findUnnamedIconButtons('<button><Trash2 />{t("x")}</button>').length, 0);
  assert.equal(findUnnamedIconButtons('<button><Plus />Add</button>').length, 0);
  assert.equal(findUnnamedIconButtons('<button>{open ? <ChevronDown /> : <ChevronRight />}</button>').length, 1);
  assert.equal(findUnnamedIconButtons('<button aria-expanded={open}>{open ? <ChevronDown /> : <ChevronRight />}</button>').length, 1);
});
