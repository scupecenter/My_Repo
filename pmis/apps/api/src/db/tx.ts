import type { Prisma } from '../generated/prisma/client';

/** The transaction client type, in its own module so session-context and logs/context can name it without importing DbService (which imports them): that triangle was two of the circular chains in the dependency graph. DbService re-exports it for existing importers. */
export type Tx = Prisma.TransactionClient;
