import { decodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';

/** The one offset-cursor list head of the sites lists: limit and offset, exactly as both lists parsed them. */
export function offsetPage(q: Record<string, unknown>): { limit: number; offset: number } {
  const limit = parseLimit(oneParam(q, 'limit'));
  const cursor = decodeCursor(oneParam(q, 'cursor'), 1);
  const offset = cursor ? Number(cursor[0]) : 0;
  if (!Number.isInteger(offset) || offset < 0) throw problems.badRequest('The cursor is not valid.');
  return { limit, offset };
}

/** The one cursor list head: limit and the raw cursor, as the warehouse lists parsed them. */
export function cursorPage(q: Record<string, unknown>): { limit: number; cursor: unknown[] | null } {
  return { limit: parseLimit(oneParam(q, 'limit')), cursor: decodeCursor(oneParam(q, 'cursor'), 1) };
}
