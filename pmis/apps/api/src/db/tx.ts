/**
 * The transaction client type, in its own leaf module so session-context
 * and logs/context can name it without importing DbService. That import
 * closed two dependency cycles reported by the dependency graph (Madge,
 * baseline in #3542): db.service -> config -> session-context ->
 * db.service and db.service -> logs/context -> db.service.
 * DbService re-exports Tx, so existing importers are unchanged.
 */
import type { Prisma } from '../generated/prisma/client';

export type Tx = Prisma.TransactionClient;
