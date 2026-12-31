import { describe, expect, it } from 'vitest';
import { findArrayConcatLiterals } from './check-array-concat-literal.mjs';

describe('LINK-13 array concat lint', () => {
  it('flags text[] || literal, allows array_append and jsonb', () => {
    const bad = "DECLARE reasons text[] := '{}';\nBEGIN\n  reasons := reasons || 'age';\nEND";
    expect(findArrayConcatLiterals(bad)).toHaveLength(1);
    const good = "DECLARE reasons text[] := '{}';\nBEGIN\n  reasons := array_append(reasons, 'age');\nEND";
    expect(findArrayConcatLiterals(good)).toHaveLength(0);
    const jsonb = "DECLARE reasons jsonb := '[]';\nBEGIN\n  reasons := reasons || '\"age\"'::jsonb;\nEND";
    expect(findArrayConcatLiterals(jsonb)).toHaveLength(0);
  });
});
