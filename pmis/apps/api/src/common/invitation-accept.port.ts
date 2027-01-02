/**
 * The one door other modules use to accept an ordinary user invitation, bound to
 * InvitationsService in app.module.ts. Callers depend on this contract in common/,
 * never on the invitations module itself (module cycle ratchet: contractors ->
 * invitations would grow the largest SCC past its ceiling).
 */
export abstract class InvitationAcceptPort {
  abstract accept(
    token: string,
    ip: string | null,
    raw: unknown,
  ): Promise<{ created: true; two_factor_enrolment_pending: boolean }>;
}
