// Synthetic state for departments, the direct manager, messages and announcements (contract 0.4.0). Lives inside the mock db.
// Everything is keyed by the user's UUID (the demo accounts' ids come from `uid(employee_id)`).
import type { AnnouncementAudience } from '@/api/types';
import { uid } from './ids';
import { STAFF } from './staff';

type MockDept = { id: string; code: string; name_en: string; name_ar: string | null; is_active: boolean };
type MockAtt = { id: string; original_name: string; ext: string; mime_type: string; size_bytes: number };
type MockLink = { kind: 'site' | 'register' | 'record'; label: string; site_id?: string; register_key?: string; entity_id?: string };
export type MockMsg = { id: string; author: string; body: string; created_at: string; edited_at?: string | null; deleted_at?: string | null; forwarded_from?: string | null; atts?: MockAtt[]; links?: MockLink[]; system_kind?: 'pin' | 'unpin' | null; system_message_id?: string | null };
/** 8069: a pin/unpin system line (content-free) and the per-thread pin rows. */
type MockPin = { message_id: string; thread_id: string; by: string; at: string };
export type MockMeetingRow = {
  id: string; title: string; body: string; site_id: string | null; starts_at: string; ends_at: string;
  provider: 'none' | 'zoom' | 'google_meet' | 'teams' | 'other'; join_url: string | null; location: string | null;
  status: 'scheduled' | 'cancelled'; version: number; created_by: string; cancelled_at: string | null;
  participants: { user_id: string; role: 'organizer' | 'required' | 'optional'; rsvp: 'pending' | 'yes' | 'no' | 'maybe'; responded_at: string | null }[];
  minutes: string | null; minutes_at: string | null; minutes_by: string | null;
  decisions: { id: string; position: number; body: string; task_id: string | null; created_by: string; created_at: string; linked_by: string | null; linked_at: string | null }[];
};
export type MockTaskProposal = { id: string; thread_id: string; message_id: string; proposed_by: string; title: string; status: 'pending' | 'linked' | 'withdrawn'; task_id: string | null; linked_by: string | null; linked_at: string | null; created_at: string };
export type MockThreadRow = { id: string; subject: string; a: string; b: string; started_by: string; original: MockMsg; replies: MockMsg[]; read: Record<string, string | null>; kind?: 'direct' | 'channel'; is_external?: boolean; /* 8078 */ members?: string[]; archived?: boolean; mutedBy?: string[]; parent_channel_id?: string | null; root_message_id?: string | null };
type MockDept = { id: string; code: string; name_en: string; name_ar: string | null; is_active: boolean };
type MockAtt = { id: string; original_name: string; ext: string; mime_type: string; size_bytes: number };
type MockLink = { kind: 'site' | 'register' | 'record'; label: string; site_id?: string; register_key?: string; entity_id?: string };
export type MockMsg = { id: string; author: string; body: string; created_at: string; edited_at?: string | null; deleted_at?: string | null; forwarded_from?: string | null; atts?: MockAtt[]; links?: MockLink[] };
export type MockThreadRow = { id: string; subject: string; a: string; b: string; started_by: string; original: MockMsg; replies: MockMsg[]; read: Record<string, string | null>; kind?: 'direct' | 'channel'; members?: string[]; archived?: boolean; mutedBy?: string[]; notifyBy?: Record<string, 'all' | 'first_unread'> };
export type MockAnnRow = {
  id: string; title: string; body: string; created_at: string; created_by: string; audience: AnnouncementAudience; recipients: string[];
  answers: Record<string, { decision: 'agree' | 'disagree'; note: string | null; at: string }>;
};

const did = (n: number) => `96000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEPARTMENTS: MockDept[] = [
  { id: did(1), code: 'PMO', name_en: 'Project Management Office', name_ar: 'مكتب إدارة المشروع', is_active: true },
  { id: did(2), code: 'RF_DESIGN', name_en: 'RF & Design', name_ar: 'التصميم والترددات', is_active: true },
  { id: did(3), code: 'CIVIL', name_en: 'Civil Works', name_ar: 'الأعمال المدنية', is_active: true },
  { id: did(4), code: 'TE_OPS', name_en: 'Telecom Equipment', name_ar: 'معدات الاتصالات', is_active: true },
  { id: did(5), code: 'SUPPORT', name_en: 'Project Support', name_ar: 'دعم المشروع', is_active: true },
  { id: did(6), code: 'WAREHOUSE', name_en: 'Warehouse', name_ar: 'المخازن', is_active: true },
  { id: did(7), code: 'LEGACY', name_en: 'Legacy Unit', name_ar: 'وحدة سابقة', is_active: false },
];

/** [employee, manager, department number]; the chain ends at the Project Manager. */
const CHAIN: [string, string | null, number][] = [
  ['1001', null, 1],
  ['1102', '1001', 2], ['1103', '1102', 2], ['1104', '1102', 2],
  ['1203', '1001', 3], ['1204', '1203', 3], ['1205', '1203', 3], ['1206', '1203', 3], ['1207', '1203', 3], ['1208', '1203', 3], ['1209', '1203', 3], ['1210', '1203', 3], ['1211', '1203', 3], ['1999', '1203', 3],
  ['1305', '1001', 4], ['1306', '1305', 4], ['1307', '1305', 4], ['1308', '1305', 4], ['1309', '1305', 4], ['1310', '1305', 4],
  ['1508', '1001', 5], ['1509', '1508', 5], ['1510', '1508', 5],
  ['1407', '1001', 6], ['1408', '1407', 6],
];

const m = (id: string, author: string, body: string, at: string): MockMsg => ({ id: `98000000-0000-4000-8000-${id.padStart(12, '0')}`, author: uid(author), body, created_at: at });

export function initOrg() {
  const managers: Record<string, string | null> = {}, deptOf: Record<string, string | null> = {};
  for (const [e, mgr, d] of CHAIN) { managers[uid(e)] = mgr ? uid(mgr) : null; deptOf[uid(e)] = did(d); }

  const threads: MockThreadRow[] = [
    {
      id: '97000000-0000-4000-8000-000000000001', subject: 'Site visit schedule for Tripoli', a: uid('1103'), b: uid('1102'), started_by: uid('1103'),
      original: m('1', '1103', 'Hello Demo User 02,\nI plan the Tripoli site visits for next week.\nCan you confirm the order?', '2026-10-26T08:00:00Z'),
      replies: [m('2', '1102', 'Start with WM105, then GM117.', '2026-10-26T09:30:00Z'), m('3', '1103', 'Understood, thank you.', '2026-10-27T07:45:00Z')],
      read: { [uid('1103')]: '2026-10-27T07:45:00Z', [uid('1102')]: '2026-10-26T09:30:00Z' },
    },
    {
      id: '97000000-0000-4000-8000-000000000002', subject: 'Weekly report format', a: uid('1001'), b: uid('1102'), started_by: uid('1001'),
      original: m('4', '1001', 'Please send the weekly report in the new format from Sunday.', '2026-10-27T10:00:00Z'), replies: [],
      read: { [uid('1001')]: '2026-10-27T10:00:00Z', [uid('1102')]: null },
    },
    {
      id: '97000000-0000-4000-8000-000000000003', subject: 'Access permit for ZW310', a: uid('1204'), b: uid('1203'), started_by: uid('1204'),
      original: m('5', '1204', 'The access permit for ZW310 is still missing.\nCould you chase the owner?', '2026-10-27T12:00:00Z'), replies: [m('6', '1203', 'I called him today. Expect it tomorrow.', '2026-10-27T15:10:00Z')],
      read: { [uid('1204')]: '2026-10-27T12:00:00Z', [uid('1203')]: '2026-10-27T15:10:00Z' },
    },
  ];

  // One sent announcement, answered by nearly everyone; Demo User 06 (1204) and Demo User 19 (1310) have not answered yet.
  const recipients = STAFF.filter((s) => s.status === 'active' && !['1001', '1210', '1211'].includes(s.employee_id)).map((s) => uid(s.employee_id));
  const answers: MockAnnRow['answers'] = {};
  recipients.forEach((r, i) => {
    if (r === uid('1204') || r === uid('1310')) return;
    answers[r] = r === uid('1306') ? { decision: 'disagree', note: 'The new hours clash with the night shift.', at: '2026-10-25T09:00:00Z' } : { decision: 'agree', note: null, at: `2026-10-25T08:${String(10 + i).padStart(2, '0')}:00Z` };
  });
  const announcements: MockAnnRow[] = [{
    id: '99000000-0000-4000-8000-000000000001', title: 'Updated site access rules', created_at: '2026-10-24T09:00:00Z', created_by: uid('1001'), audience: { all: true }, recipients, answers,
    body: 'From Sunday every site visit needs the access permit number in the task comment.\nPlease read the rules and confirm.',
  }];
  return { departments: DEPARTMENTS.map((d) => ({ ...d })), managers, deptOf, threads, announcements,
    msgFeatures: undefined as Record<string, unknown> | undefined, msgFeaturesVersion: undefined as number | undefined,
    searchFeatures: undefined as Record<string, unknown> | undefined, searchFeaturesVersion: undefined as number | undefined,
    searchFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    pinsFeatures: undefined as Record<string, unknown> | undefined, pinsFeaturesVersion: undefined as number | undefined,
    advancedFeatures: undefined as Record<string, unknown> | undefined, advancedFeaturesVersion: undefined as number | undefined,
    advancedFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    pinsFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    reactionsFeatures: undefined as Record<string, unknown> | undefined, reactionsFeaturesVersion: undefined as number | undefined,
    reactionsFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    channelThreadsFeatures: undefined as Record<string, unknown> | undefined, channelThreadsFeaturesVersion: undefined as number | undefined,
    channelThreadsFeaturesUpdated: undefined as { by: string; at: string } | undefined, threadFollows: {} as Record<string, string[]>,
    messagePins: [] as MockPin[], threadPins: {} as Record<string, string[]>,
    msgFeaturesUpdated: undefined as { by: string; at: string } | undefined, pendingAtts: [] as MockAtt[],
    channelsFeatures: undefined as Record<string, unknown> | undefined, channelsFeaturesVersion: undefined as number | undefined,
    channelsFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    meetingsFeatures: undefined as Record<string, unknown> | undefined, meetingsFeaturesVersion: undefined as number | undefined,
    meetingsFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    meetings: [] as MockMeetingRow[], taskProposals: [] as MockTaskProposal[], presence: {} as Record<string, { status: string; message: string | null; until: string | null; last_active?: string }>,
    presenceFeatures: undefined as Record<string, unknown> | undefined, presenceFeaturesVersion: undefined as number | undefined,
    linkPreviewFeatures: undefined as Record<string, unknown> | undefined, linkPreviewFeaturesVersion: undefined as number | undefined,
    linkPreviewFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    linkPreviewHides: {} as Record<string, string[]>, // 8074: message_id -> the url hashes the sender removed
    draftsFeatures: undefined as Record<string, unknown> | undefined, draftsFeaturesVersion: undefined as number | undefined,
    draftsFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    messageDrafts: {} as Record<string, Record<string, { body: string; attachment_ids: string[]; updated_at: string }>>, // 8077: thread_id -> user_id -> the draft
    externalFeatures: undefined as Record<string, unknown> | undefined, externalFeaturesVersion: undefined as number | undefined,
    externalFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    externalInvites: [] as { id: string; channel_id: string; email: string; created_at: string; accepted: boolean; revoked: boolean }[], // 8078
    askFeatures: undefined as Record<string, unknown> | undefined, askFeaturesVersion: undefined as number | undefined,
    askFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    askThreads: [] as { id: string; user_id: string; title: string; created_at: string; last_message_at: string }[], // 8080: per-person, private
    askMessages: [] as { id: string; thread_id: string; role: 'question' | 'answer'; body: string; citations: { href: string; label: string }[]; created_at: string }[], // 8080
    externalGuests: {} as Record<string, { user_id: string; email: string; display_name: string; left: boolean }[]>, // 8078: channel_id -> guests
    presenceFeaturesUpdated: undefined as { by: string; at: string } | undefined,
    presenceVisibility: {} as Record<string, 'everyone' | 'organization' | 'nobody'> };
  return { departments: DEPARTMENTS.map((d) => ({ ...d })), managers, deptOf, threads, announcements,
    msgFeatures: undefined as Record<string, unknown> | undefined, msgFeaturesVersion: undefined as number | undefined,
    msgFeaturesUpdated: undefined as { by: string; at: string } | undefined, pendingAtts: [] as MockAtt[],
    channelsFeatures: undefined as Record<string, unknown> | undefined, channelsFeaturesVersion: undefined as number | undefined,
    channelsFeaturesUpdated: undefined as { by: string; at: string } | undefined };
}
