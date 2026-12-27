export type AuthMethod = 'local' | 'm365' | 'break_glass';
export type UserStatus = 'pending_assignment' | 'active' | 'suspended' | 'disabled';

export interface SessionRow {
  id: string;
  authMethod: AuthMethod;
  csrfToken: string;
  createdAt: Date;
  lastActivityAt: Date;
  expiresAt: Date;
  stepupAt: Date | null;
  /** The session passed a code (TOTP or recovery code) at sign-in. */
  twoFactor: boolean;
  /** The database clock at the moment the session was read; every age check uses it. */
  dbNow: Date;
}

export interface UserRow {
  id: string;
  email: string;
  displayName: string;
  employeeId: string | null;
  phone: string | null;
  status: UserStatus;
  locale: string;
  theme: string;
  /** 0130: the stored personal UI design (null = the organization default) and the design the user sees. */
  uiBrand: string | null;
  brand: string;
}

/** Cached for at most 60 seconds (ADR 0002 section 5). */
export interface UserState {
  isAdmin: boolean;
  hasAssignment: boolean;
  mustChange: boolean;
  /** pending_assignment, or active without an active assignment and not a System Admin. */
  pending: boolean;
  /** Set for a guest account (migration 0872): its end date and whether an admin ended it. Null for everyone else. */
  guest: { expiresAt: Date; ended: boolean } | null;
  /** 8078: a live external-channel guest participant row (a limited account with no assignment). */
  externalGuest: boolean;
  /** 12708: set for a contractors/vendors gateway identity; null for everyone else. */
  external: { kind: string; roleCode: string; status: string; partyId: string; enabled: boolean } | null;
  /** 12730: bound to a contractors/vendors company; confined to the portal workspace routes. */
  portalMember: boolean;
}

export interface AuthContext {
  session: SessionRow;
  user: UserRow;
  state: UserState;
  ip: string | null;
  live: boolean;
  /** Set when the request came with a personal API token (migration 0890) instead of a session: the token id and its scopes. */
  apiToken?: { id: string; scopes: string[] };
}

declare module 'express-serve-static-core' {
  interface Request {
    id?: string;
    auth?: AuthContext;
  }
}
