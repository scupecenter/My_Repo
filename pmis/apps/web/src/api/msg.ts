// Messages, announcements, departments and the direct manager (contract 0.4.0, ADR 0013).
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, downloadFile, viewFile } from './client';
import { usePollMs } from './uiFeatures';
import { useEffect, useRef } from 'react';
import type { AnnouncementDetail, AnnouncementInput, AnnouncementResponse, AnnouncementSummary, ChannelFeatures, ChannelFeaturesState, Department, DepartmentInput, MessageAttachment, MessageContacts, MessageLinkInput, ChannelThreadRootList, ConnectChannelThreads, ConnectChannelThreadsState, ConnectPins, ConnectPinsState, ConnectAdvanced, ConnectAdvancedState, ConnectSearch, ConnectSearchState, ConnectDrafts, ConnectDraftsState, ConnectExternalChannels, ConnectExternalChannelsState, ExternalChannelGuests, ExternalAcceptResult, ConnectLinkPreviews, ConnectLinkPreviewsState, ConnectPresence, ConnectPresenceState, PresenceRef, MessageSearchPage, MessageThread, MessageThreadSummary, MessagingFeatures, MessagingFeaturesState, MessagingReactions, MessagingReactionsState, Page, PendingAnnouncement, TaskProposal, UserDetail, UserRef } from './types';

const LIVE = { 'X-Workspace-Live': '1' };
import type {
  AnnouncementDetail, AnnouncementInput, AnnouncementResponse, AnnouncementSummary, ChannelFeatures, ChannelFeaturesState, Department, DepartmentInput, MessageAttachment, MessageContacts, MessageItem, MessageLinkInput, ChannelThreadRootList, ConnectChannelThreads, ConnectChannelThreadsState, ConnectPins, ConnectPinsState, ConnectSearch, ConnectSearchState, ConnectDrafts, ConnectDraftsState, ConnectExternalChannels, ConnectExternalChannelsState, ExternalChannelGuests, ExternalAcceptResult, ConnectLinkPreviews, ConnectLinkPreviewsState, ConnectPresence, ConnectPresenceState, PresenceRef, MessageSearchPage, MessageThread, MessageThreadSummary,
  MessagingFeatures, MessagingFeaturesState, MessagingReactions, MessagingReactionsState, Page, PendingAnnouncement, SavedReply, UserDetail, UserRef,
} from './types';

const LIVE = { 'X-Sham-Live': '1' };
/** Fallback of the menu polling interval (the setting ui.features polling.menu_seconds, 0.15.849). Timer-driven polls never count as user activity. */
export const POLL_MS = 60_000;
type Snap = { rollback: () => void };

// ------------------------------------------------------------------ messages
type ThreadList = Page<MessageThreadSummary> & { unread_total: number };

export const useMessageContacts = (enabled = true) => useQuery({ queryKey: ['message-contacts'], enabled, queryFn: () => api.get<MessageContacts>('/messages/contacts') });

export const useMessageThreads = (unread: boolean) => {
  const poll = usePollMs().menu;
  return useQuery({
    queryKey: ['threads', { unread }], refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<ThreadList>('/messages/threads', { query: { unread: unread || undefined, limit: 100 } }),
  });
};

/** Unread badge of the sidebar. A timer-driven call, so it sends X-Workspace-Live. */
export const useUnreadTotal = (enabled: boolean) => {
  const poll = usePollMs().menu;
  return useQuery({
    queryKey: ['messages-unread'], enabled, refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<ThreadList>('/messages/threads', { query: { limit: 1 }, headers: LIVE }).then((r) => r.unread_total),
  });
};

export const useThread = (id: string | undefined) => useQuery({ queryKey: ['thread', id], enabled: !!id, queryFn: () => api.get<MessageThread>(`/messages/threads/${id}`) });

const refreshLists = (qc: QueryClient) => { void qc.invalidateQueries({ queryKey: ['threads'] }); void qc.invalidateQueries({ queryKey: ['messages-unread'] }); };

export const useStartThread = () => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { to_user_id: string; subject: string; body: string } & MessageExtras>({
    mutationFn: (body) => api.post('/messages/threads', { body }), onSettled: () => refreshLists(qc),
  });
};

/** FT-10: one file into a thread (or staged, with a null thread, for a thread not yet started). */
export function useUploadChatAttachment(threadId: string | null) {
  return useMutation<MessageAttachment, ApiError, { file: File }>({
    mutationFn: ({ file }) => {
      const f = new FormData();
      f.append('file', file);
      return api.post<MessageAttachment>(threadId ? `/messages/threads/${threadId}/attachments` : '/messages/attachments', { body: f });
    },
  });
}

/** FT-10: open a linked attachment (a safe type shows in a tab, anything else downloads). */
export const downloadChatAttachment = (threadId: string, a: MessageAttachment) =>
  viewFile(`/messages/threads/${threadId}/attachments/${a.id}`, a.mime_type);

/** The reply shows at once at the top of the replies; it is taken back when the server refuses. */
export function useReply(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { body: string; author: UserRef } & MessageExtras, Snap>({
    mutationFn: ({ body, mention_user_ids, attachment_ids, links }) => api.post(`/messages/threads/${threadId}/replies`, { body: { body, mention_user_ids, attachment_ids, links } }),
    onMutate: async ({ body, author }) => {
      const k = ['thread', threadId];
      await qc.cancelQueries({ queryKey: k });
      const before = qc.getQueryData<MessageThread>(k);
      if (before) qc.setQueryData<MessageThread>(k, { ...before, replies: [{ id: `pending-${Date.now()}`, author, body, created_at: new Date().toISOString(), mentions: [], attachments: [] }, ...before.replies] });
      return { rollback: () => qc.setQueryData(k, before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
    onSettled: () => refreshLists(qc),
  });
}

/** Opening a thread marks it read: the dot and the badge drop at once. */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string, Snap>({
    mutationFn: (id) => api.post<void>(`/messages/threads/${id}/read`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['threads'] });
      const snaps = qc.getQueriesData<ThreadList>({ queryKey: ['threads'] });
      const wasUnread = snaps.some(([, d]) => d?.items.some((x) => x.id === id && x.unread));
      snaps.forEach(([k, d]) => d && qc.setQueryData<ThreadList>(k, { ...d, items: d.items.map((x) => (x.id === id ? { ...x, unread: false } : x)), unread_total: Math.max(0, d.unread_total - (d.items.some((x) => x.id === id && x.unread) ? 1 : 0)) }));
      const badge = qc.getQueryData<number>(['messages-unread']);
      if (wasUnread && badge !== undefined) qc.setQueryData(['messages-unread'], Math.max(0, badge - 1));
      return { rollback: () => { snaps.forEach(([k, d]) => qc.setQueryData(k, d)); qc.setQueryData(['messages-unread'], badge); } };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => refreshLists(qc),
  });
}

// ------------------------------------------------------------------ announcements
export const useAnnouncements = () => useQuery({ queryKey: ['announcements'], queryFn: () => api.get<Page<AnnouncementSummary>>('/announcements', { query: { limit: 200 } }).then((r) => r.items) });
export const useAnnouncement = (id: string) => useQuery({ queryKey: ['announcement', id], queryFn: () => api.get<AnnouncementDetail>(`/announcements/${id}`) });
export const useAnnouncementResponses = (id: string, decision: string) =>
  useInfiniteQuery({
    queryKey: ['announcement-responses', id, decision], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.get<Page<AnnouncementResponse>>(`/announcements/${id}/responses`, { query: { decision: decision || undefined, limit: 200, cursor: pageParam } }),
    getNextPageParam: (p) => p.page.next_cursor ?? undefined,
  });
export const useSendAnnouncement = () => {
  const qc = useQueryClient();
  return useMutation<AnnouncementSummary, ApiError, AnnouncementInput>({
    mutationFn: (body) => api.post('/announcements', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['announcements'] }); void qc.invalidateQueries({ queryKey: ['announcement-pending'] }); },
  });
};
export const exportAnnouncement = (id: string) => downloadFile(`/announcements/${id}/responses/export`);

export const usePendingAnnouncements = (enabled: boolean) => {
  const poll = usePollMs().menu;
  return useQuery({
    queryKey: ['announcement-pending'], enabled, refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<{ items: PendingAnnouncement[] }>('/me/announcements/pending', { headers: LIVE }).then((r) => r.items),
  });
};

/** Answers one announcement. It leaves the pop-up queue at once; if the server refuses it comes back (a 409 means it was already answered elsewhere, so it stays gone). */
export function useRespond() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; decision: 'agree' | 'disagree'; note?: string }, Snap>({
    mutationFn: ({ id, decision, note }) => api.post<void>(`/announcements/${id}/respond`, { body: { decision, ...(decision === 'disagree' ? { note } : {}) } }),
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: ['announcement-pending'] });
      const before = qc.getQueryData<PendingAnnouncement[]>(['announcement-pending']);
      qc.setQueryData<PendingAnnouncement[]>(['announcement-pending'], before?.filter((x) => x.id !== id));
      return { rollback: () => qc.setQueryData(['announcement-pending'], before) };
    },
    onError: (e, _v, c) => { if (e.status !== 409) c?.rollback(); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['announcement-pending'] }); void qc.invalidateQueries({ queryKey: ['announcements'] }); },
  });
}

// ------------------------------------------------------------------ departments and manager
export const useDepartments = (includeInactive = false) =>
  useQuery({ queryKey: ['departments', { includeInactive }], queryFn: () => api.get<{ items: Department[] }>('/departments', { query: { include_inactive: includeInactive || undefined } }).then((r) => r.items) });

export const useCreateDepartment = () => {
  const qc = useQueryClient();
  return useMutation<Department, ApiError, DepartmentInput>({ mutationFn: (body) => api.post('/departments', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['departments'] }); } });
};
/** Edit or (de)activate: the row changes in the list at once and goes back if the server refuses. */
export function useUpdateDepartment() {
  const qc = useQueryClient();
  return useMutation<Department, ApiError, { dept: Department; patch: DepartmentInput }, Snap>({
    mutationFn: ({ dept, patch }) => api.patch(`/departments/${dept.id}`, { body: patch }),
    onMutate: async ({ dept, patch }) => {
      await qc.cancelQueries({ queryKey: ['departments'] });
      const snaps = qc.getQueriesData<Department[]>({ queryKey: ['departments'] });
      const { reason: _r, code, ...rest } = patch; void _r;
      snaps.forEach(([k, d]) => d && qc.setQueryData(k, d.map((x) => (x.id === dept.id ? { ...x, ...rest, code: code.toUpperCase() } : x))));
      return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['departments'] }); },
  });
}

// ------------------------------------------------------------------ M1 (0.15.8056): open messaging "Connect"

/** The switch and the windows for the composer (any signed-in user). */
export const useMessageFeatures = (enabled = true) => useQuery({ queryKey: ['msg-features'], enabled, queryFn: () => api.get<MessagingFeaturesState>('/messages/features') });

// ------------------------------------------------------------------ MSG-1 GAP-2 (2894): personal saved replies
export const useSavedReplies = (enabled = true) => useQuery({ queryKey: ['saved-replies'], enabled, queryFn: () => api.get<SavedReply[]>('/messages/saved-replies') });

export const useSaveSavedReply = () => {
  const qc = useQueryClient();
  return useMutation<SavedReply, ApiError, { title: string; body: string }>({
    mutationFn: (b) => api.post<SavedReply>('/messages/saved-replies', { body: b }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['saved-replies'] }); },
  });
};

export const useDeleteSavedReply = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/messages/saved-replies/${id}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['saved-replies'] }); },
  });
};

/** Chat search (8068): the switch and the paging options for the boxes (any signed-in user). */
export const useConnectSearchFeatures = (enabled = true) => useQuery({ queryKey: ['connect-search-features'], enabled, queryFn: () => api.get<ConnectSearch>('/messages/search/features'), staleTime: 30_000 });

export type ConnectSearchFilters = { thread_id?: string; from_user_id?: string; date_from?: string; date_to?: string; has?: 'attachment' | 'link' | 'voice' };

/** Chat search over my threads (8068): exact first, the fuzzy pass marked; keyset paging with the cursor. */
export const useMessageSearch = (q: string, filters: ConnectSearchFilters = {}, minLen = 2, cursor: string | null = null) => useQuery({
  queryKey: ['msg-search', q, filters, cursor], enabled: q.trim().length >= minLen, placeholderData: (prev) => prev,
  queryFn: () => api.get<MessageSearchPage>('/messages/search', { query: { q: q.trim(), ...filters, ...(cursor ? { cursor } : {}) } }),
});

/** One file for the message being written; the send claims its id. */
export const useUploadAttachment = () => useMutation<MessageAttachment, ApiError, File>({
  mutationFn: (file) => { const fd = new FormData(); fd.append('file', file); return api.post('/messages/uploads', { body: fd }); },
});

export type MessageExtras = { mention_user_ids?: string[]; attachment_ids?: string[]; links?: MessageLinkInput[] };

export function useEditMessage(threadId: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; body: string }>({
    mutationFn: ({ id, body }) => api.patch(`/messages/${id}`, { body: { body } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['thread', threadId] }); void qc.invalidateQueries({ queryKey: ['threads'] }); },
  });
}

export function useDeleteMessage(threadId: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.del(`/messages/${id}`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['thread', threadId] }); void qc.invalidateQueries({ queryKey: ['threads'] }); },
  });
}

/** Forward a message; resolves to the thread holding the copy. */
export function useForwardMessage() {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; to_user_id: string }>({
    mutationFn: ({ id, to_user_id }) => api.post(`/messages/actions/${id}/forward`, { body: { to_user_id } }),
    onSettled: () => refreshLists(qc),
  });
}

// ------------------------------------------------------------------ channels (M2, contract 0.15.2110)

export const useChannelsFeatures = (enabled = true) => useQuery({ queryKey: ['channels-features'], enabled, queryFn: () => api.get<ChannelFeatures>('/messages/channels/features') });

export const useStartChannel = () => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { member_ids: string[]; subject: string; body: string; external?: boolean; attachment_ids?: string[]; links?: MessageLinkInput[] }>({
    mutationFn: (b) => api.post<MessageThread>('/messages/channels', { body: b }),
    onSuccess: () => refreshLists(qc),
  });
};

export const useChannelAddMember = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { user_id: string }>({
    mutationFn: (b) => api.post<MessageThread>(`/messages/threads/${threadId}/members`, { body: b }),
    onSuccess: (t) => { qc.setQueryData(['thread', threadId], t); refreshLists(qc); },
  });
};

export const useChannelRemoveMember = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, string>({
    mutationFn: (userId) => api.del<MessageThread>(`/messages/threads/${threadId}/members/${userId}`),
    onSuccess: (t) => { qc.setQueryData(['thread', threadId], t); refreshLists(qc); },
  });
};

export const useLeaveChannel = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (threadId) => api.post<void>(`/messages/threads/${threadId}/leave`),
    onSuccess: () => refreshLists(qc),
  });
};

export const useRenameChannel = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { subject: string }>({
    mutationFn: (b) => api.patch<MessageThread>(`/messages/threads/${threadId}`, { body: b }),
    onSuccess: (t) => { qc.setQueryData(['thread', threadId], t); refreshLists(qc); },
  });
};

export const useArchiveChannel = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { archived: boolean }>({
    mutationFn: (b) => api.post<MessageThread>(`/messages/threads/${threadId}/archive`, { body: b }),
    onSuccess: (t) => { qc.setQueryData(['thread', threadId], t); refreshLists(qc); },
  });
};

export const useSetThreadPrefs = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { muted: boolean; muted_until?: string | null }>({
    mutationFn: (b) => api.put<MessageThread>(`/messages/threads/${threadId}/prefs`, { body: b }),
    onSuccess: (t) => { qc.setQueryData(['thread', threadId], t); },
  });
};

export const useChannelsSettings = (enabled = true) => useQuery({ queryKey: ['channels-settings'], enabled, queryFn: () => api.get<ChannelFeaturesState>('/settings/channels-features'), staleTime: 30_000 });

export function useSetChannelsSettings() {
  const qc = useQueryClient();
  return useMutation<ChannelFeaturesState, ApiError, { version?: number; reason: string; value: Partial<ChannelFeatures> }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/channels-features', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['channels-settings'] }); void qc.invalidateQueries({ queryKey: ['channels-features'] }); },
  });
}

// ------------------------------------------------------------------ reactions (8067)

/** The reactions switch and emoji set, for the composer and the bubbles. */
export const useReactionsFeatures = (enabled = true) => useQuery({ queryKey: ['reactions-features'], enabled, queryFn: () => api.get<MessagingReactions>('/messages/reactions/features'), staleTime: 30_000 });

/** React to a message (one emoji per person; a different one replaces). The server answers the whole thread. */
export function useReactToMessage(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; emoji: string }>({
    mutationFn: ({ id, emoji }) => api.post(`/messages/actions/${id}/reactions`, { body: { emoji } }),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
    onSettled: () => refreshLists(qc),
  });
}

/** Remove my reaction from a message. */
export function useRemoveReaction(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.del(`/messages/actions/${id}/reactions`),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
    onSettled: () => refreshLists(qc),
  });
}

/** Settings > Connect > Reactions (8067). */
export const useReactionsSettings = (enabled = true) => useQuery({ queryKey: ['reactions-settings'], enabled, queryFn: () => api.get<MessagingReactionsState>('/settings/messaging-reactions'), staleTime: 30_000 });

export function useSetReactionsSettings() {
  const qc = useQueryClient();
  return useMutation<MessagingReactionsState, ApiError, { version: number; reason: string; value: MessagingReactions }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/messaging-reactions', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['reactions-settings'] }); void qc.invalidateQueries({ queryKey: ['reactions-features'] }); },
  });
}

/** The pins switch and caps (8069), for the bubbles, the thread header and the list. */
export const usePinsFeatures = (enabled = true) => useQuery({ queryKey: ['connect-pins-features'], enabled, queryFn: () => api.get<ConnectPins>('/messages/pins/features'), staleTime: 30_000 });

/** Pin or unpin a message in its thread (8069). The server answers the whole thread. */
export function usePinMessage(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; on: boolean }>({
    mutationFn: ({ id, on }) => api.post(`/messages/actions/${id}/pin`, { body: { on } }),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
    onSettled: () => refreshLists(qc),
  });
}

/** Pin or unpin a thread in my own list (8069). */
export function usePinThread() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; on: boolean }>({
    mutationFn: ({ id, on }) => api.post(`/messages/threads/${id}/pin`, { body: { on } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['threads'] }); },
  });
}

/** Settings > Connect > Pins (8069). */
export const useConnectPinsSettings = (enabled = true) => useQuery({ queryKey: ['connect-pins-settings'], enabled, queryFn: () => api.get<ConnectPinsState>('/settings/connect-pins'), staleTime: 30_000 });

export function useSetConnectPinsSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectPinsState, ApiError, { version: number; reason: string; value: ConnectPins }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-pins', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-pins-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-pins-features'] }); },
  });
}

// ------------------------------------------------------------------ channel threads (8071)

/** The channel-threads switch, the auto-follow switches and the panel cap (8071), for the flow, the panel and the Threads view. */
export const useChannelThreadsFeatures = (enabled = true) => useQuery({ queryKey: ['connect-channel-threads-features'], enabled, queryFn: () => api.get<ConnectChannelThreads>('/messages/channel-threads/features'), staleTime: 30_000 });

/** A channel's thread roots, paged by the door's keyset cursor (8071). */
export const useChannelThreadRoots = (channelId: string | undefined, filter: 'all' | 'started' | 'following') =>
  useInfiniteQuery({
    queryKey: ['channel-threads', channelId, filter], enabled: !!channelId, initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.get<ChannelThreadRootList>(`/messages/channels/${channelId}/threads`, { query: { filter, cursor: pageParam } }),
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  });

/** Start (or open) the thread of a channel flow message, optionally landing the first reply (8071). The server answers the thread. */
export function useStartChannelThread() {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; body?: string }>({
    mutationFn: ({ id, body }) => api.post(`/messages/actions/${id}/thread`, { body: body ? { body } : {} }),
    onSuccess: (t) => { qc.setQueryData(['thread', t.id], t); if (t.parent_channel_id) void qc.invalidateQueries({ queryKey: ['thread', t.parent_channel_id] }); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['channel-threads'] }); },
  });
}

/** Follow or unfollow a channel thread (8071). The server answers the thread. */
export function useFollowThread() {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; on: boolean }>({
    mutationFn: ({ id, on }) => api.post(`/messages/threads/${id}/follow`, { body: { on } }),
    onSuccess: (t) => qc.setQueryData(['thread', t.id], t),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['channel-threads'] }); },
  });
}

/** Settings > Connect > Channel threads (8071). */
export const useConnectChannelThreadsSettings = (enabled = true) => useQuery({ queryKey: ['connect-channel-threads-settings'], enabled, queryFn: () => api.get<ConnectChannelThreadsState>('/settings/connect-channel-threads'), staleTime: 30_000 });

export function useSetConnectChannelThreadsSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectChannelThreadsState, ApiError, { version: number; reason: string; value: ConnectChannelThreads }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-channel-threads', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-channel-threads-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-channel-threads-features'] }); },
  });
}

/** The presence switch, the thresholds and the visibility defaults (8072): every dot, the menu and the heartbeat gate on it. */
export const usePresenceFeatures = (enabled = true) => useQuery({ queryKey: ['connect-presence-features'], enabled, queryFn: () => api.get<ConnectPresence>('/messages/presence/features'), staleTime: 30_000 });

/** Settings > Connect > Presence (8072). */
export const useConnectPresenceSettings = (enabled = true) => useQuery({ queryKey: ['connect-presence-settings'], enabled, queryFn: () => api.get<ConnectPresenceState>('/settings/connect-presence'), staleTime: 30_000 });

export function useSetConnectPresenceSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectPresenceState, ApiError, { version: number; reason: string; value: ConnectPresence }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-presence', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-presence-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-presence-features'] }); },
  });
}

/** The link-previews switch, caps and lists (8074); while off, links render as plain links and nothing shows. */
export const useLinkPreviewFeatures = (enabled = true) => useQuery({ queryKey: ['connect-link-previews-features'], enabled, queryFn: () => api.get<ConnectLinkPreviews>('/messages/link-previews/features'), staleTime: 30_000 });

/** Settings > Connect > Link previews (8074). */
export const useConnectLinkPreviewsSettings = (enabled = true) => useQuery({ queryKey: ['connect-link-previews-settings'], enabled, queryFn: () => api.get<ConnectLinkPreviewsState>('/settings/connect-link-previews'), staleTime: 30_000 });

export function useSetConnectLinkPreviewsSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectLinkPreviewsState, ApiError, { version: number; reason: string; value: ConnectLinkPreviews }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-link-previews', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-link-previews-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-link-previews-features'] }); },
  });
}

/** 8074: the sender removes a card from their message for everyone, or brings it back (hidden: false). The server answers the whole thread. */
export function useHideLinkPreview(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { id: string; url_hash: string; hidden: boolean }>({
    mutationFn: ({ id, url_hash, hidden }) => api.post(`/messages/${id}/link-previews/hide`, { body: { url_hash, hidden } }),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
    onSettled: () => refreshLists(qc),
  });
}

/** The drafts switch, the character cap and the save debounce (8077); while off the composer keeps no drafts. */
export const useDraftFeatures = (enabled = true) => useQuery({ queryKey: ['connect-drafts-features'], enabled, queryFn: () => api.get<ConnectDrafts>('/messages/drafts/features'), staleTime: 30_000 });

/** Settings > Connect > Drafts (8077). */
export const useConnectDraftsSettings = (enabled = true) => useQuery({ queryKey: ['connect-drafts-settings'], enabled, queryFn: () => api.get<ConnectDraftsState>('/settings/connect-drafts'), staleTime: 30_000 });

export function useSetConnectDraftsSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectDraftsState, ApiError, { version: number; reason: string; value: ConnectDrafts }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-drafts', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-drafts-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-drafts-features'] }); },
  });
}

/** 8077: save my draft of a thread; an empty body clears it. Silent by design (the composer autosaves): the thread
 * cache updates but no list invalidation rides every keystroke save - the list refetches on its own cadence. */
export function usePutDraft(threadId: string) {
  const qc = useQueryClient();
  return useMutation<MessageThread, ApiError, { body: string; attachment_ids?: string[] }>({
    mutationFn: (b) => api.put<MessageThread>(`/messages/threads/${threadId}/draft`, { body: b }),
    onSuccess: (t) => qc.setQueryData(['thread', threadId], t),
  });
}

/** The external-channels switch and its limits, for the creation toggle and the members tab (8078). */
export const useExternalFeatures = (enabled = true) => useQuery({ queryKey: ['connect-external-features'], enabled, queryFn: () => api.get<ConnectExternalChannels>('/messages/external/features'), staleTime: 30_000 });

/** Settings > Connect > External channels (8078). */
export const useConnectExternalSettings = (enabled = true) => useQuery({ queryKey: ['connect-external-settings'], enabled, queryFn: () => api.get<ConnectExternalChannelsState>('/settings/connect-external-channels'), staleTime: 30_000 });

export function useSetConnectExternalSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectExternalChannelsState, ApiError, { version: number; reason: string; value: ConnectExternalChannels }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-external-channels', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-external-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-external-features'] }); },
  });
}

/** 8078: the channel's guests and invites (the members tab of an external channel). */
export const useExternalGuests = (threadId: string, enabled = true) => useQuery({ queryKey: ['external-guests', threadId], enabled, queryFn: () => api.get<ExternalChannelGuests>(`/messages/threads/${threadId}/external`), staleTime: 15_000 });

export function useInviteExternal(threadId: string) {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { email: string }>({
    mutationFn: (b) => api.post(`/messages/threads/${threadId}/external/invites`, { body: b }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['external-guests', threadId] }); },
  });
}

export function useRevokeExternalInvite(threadId: string) {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, { inviteId: string }>({
    mutationFn: ({ inviteId }) => api.post(`/messages/external/invites/${inviteId}/revoke`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['external-guests', threadId] }); },
  });
}

export function useRemoveExternalGuest(threadId: string) {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, { userId: string }>({
    mutationFn: ({ userId }) => api.del(`/messages/threads/${threadId}/external/guests/${userId}`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['external-guests', threadId] }); void qc.invalidateQueries({ queryKey: ['thread', threadId] }); },
  });
}

/** 8078: the public accept door of a mailed guest link (no session; the token is the authority). */
export function useAcceptExternal(token: string) {
  return useMutation<ExternalAcceptResult, ApiError, { display_name: string; password: string }>({
    mutationFn: (b) => api.post('/messages/external/accept', { body: { token, ...b } }),
  });
}

/** 8072: my own row (status, note, clear-after) through the 2120 door; the menu reads and writes it. */
export const useMyPresence = (meId: string | undefined, on: boolean) => useQuery({
  queryKey: ['my-presence', meId], enabled: on && !!meId, staleTime: 30_000,
  queryFn: () => api.get<Record<string, PresenceRef>>('/meetings/presence', { query: { users: meId! } }),
});

export function useSetMyPresence() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { status: string; message?: string | null; until?: string | null }>({
    mutationFn: (body) => api.put('/me/presence', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['my-presence'] }); void qc.invalidateQueries({ queryKey: ['threads'] }); },
  });
}

/**
 * 8072: the heartbeat. While the door is on and the tab is visible, a user gesture or ~30s of visibility marks me active
 * (POST /me/presence/touch; the door no-ops while off and a held Busy/DND survives). Gestures are throttled to one touch a minute.
 */
export function usePresenceHeartbeat() {
  const f = usePresenceFeatures();
  const on = f.data?.enabled === true;
  const last = useRef(0);
  useEffect(() => {
    if (!on) return;
    const beat = () => { void api.post('/me/presence/touch').catch((err: unknown) => { console.warn('[p1] msg.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; }); };
    const gesture = () => { const n = Date.now(); if (n - last.current < 60_000) return; last.current = n; beat(); };
    const tick = window.setInterval(() => { if (document.visibilityState === 'visible') beat(); }, 30_000);
    const opts: AddEventListenerOptions = { passive: true };
    window.addEventListener('pointerdown', gesture, opts);
    window.addEventListener('keydown', gesture, opts);
    beat();
    return () => { window.clearInterval(tick); window.removeEventListener('pointerdown', gesture); window.removeEventListener('keydown', gesture); };
  }, [on]);
}

/** Settings > Connect > Search (8068). */
export const useConnectSearchSettings = (enabled = true) => useQuery({ queryKey: ['connect-search-settings'], enabled, queryFn: () => api.get<ConnectSearchState>('/settings/connect-search'), staleTime: 30_000 });

export function useSetConnectSearchSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectSearchState, ApiError, { version: number; reason: string; value: ConnectSearch }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-search', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-search-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-search-features'] }); },
  });
}

/** Settings > Connect (8056). */
export const useMessagingSettings = (enabled = true) => useQuery({ queryKey: ['messaging-settings'], enabled, queryFn: () => api.get<MessagingFeaturesState>('/settings/messaging-features'), staleTime: 30_000 });

export function useSetMessagingSettings() {
  const qc = useQueryClient();
  return useMutation<MessagingFeaturesState, ApiError, { version: number; reason: string; value: MessagingFeatures }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/messaging-features', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['messaging-settings'] }); void qc.invalidateQueries({ queryKey: ['msg-features'] }); },
  });
}

/** Sets the direct manager and the department; the detail page shows them at once and takes them back on a refusal. */
export function useSetOrg(userId: string) {
  const qc = useQueryClient();
  return useMutation<UserDetail, ApiError, { manager: UserRef | null; department: Department | null; reason: string }, Snap>({
    mutationFn: ({ manager, department, reason }) => api.put(`/users/${userId}/org`, { body: { manager_id: manager?.id ?? null, department_id: department?.id ?? null, reason } }),
    onMutate: async ({ manager, department }) => {
      const k = ['user', userId];
      await qc.cancelQueries({ queryKey: k });
      const before = qc.getQueryData<UserDetail>(k);
      if (before) qc.setQueryData<UserDetail>(k, { ...before, manager, department: department ? { id: department.id, code: department.code, name_en: department.name_en, name_ar: department.name_ar } : null });
      return { rollback: () => qc.setQueryData(k, before) };
    },
    onError: (_e, _v, c) => c?.rollback(),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['user', userId] }); void qc.invalidateQueries({ queryKey: ['users'] }); void qc.invalidateQueries({ queryKey: ['message-contacts'] }); void qc.invalidateQueries({ queryKey: ['departments'] }); },
  });
}

/** 0161: the admin edits the display name and the employee number of a user (`PATCH /users/{id}`; step-up by the client). E-mail and phone stay on the verified request flow. */
export function useSetIdentity(user: UserDetail) {
  const qc = useQueryClient();
  return useMutation<UserDetail, ApiError, { display_name?: string; employee_id?: string; reason: string }>({
    mutationFn: (body) => api.patch<UserDetail>(`/users/${user.id}`, { version: user.version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['user', user.id] }); void qc.invalidateQueries({ queryKey: ['users'] }); },
  });
}

/**
 * The numbers beside Approvals and My Work in the menu: the totals the two lists already answer (`counts.total` of GET /approvals and of the do-now bucket of
 * GET /me/tasks) read by one light call, GET /me/menu-counts. Read again every minute like the unread messages, not while the tab is hidden.
 */
export function useMenuCounts(approvals: boolean, myWork: boolean): { approvals: number; my_work: number } {
  const poll = usePollMs().menu;
  // one light call for both numbers (N-002); the poll pauses while the tab is hidden (refetchIntervalInBackground false, N-024)
  const q = useQuery({ queryKey: ['menu-count'], enabled: approvals || myWork, refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<{ approvals: number | null; my_work: number | null }>('/me/menu-counts', { headers: LIVE }) });
  return { approvals: approvals ? q.data?.approvals ?? 0 : 0, my_work: myWork ? q.data?.my_work ?? 0 : 0 };
}

/** Settings > Connect > Advanced (8082): moderation, eDiscovery, DLP, meeting artifacts, project
 * channels, context, analytics, edit history, E2E boundary. Master + sub-switches off by default. */
export const useConnectAdvancedSettings = (enabled = true) => useQuery({ queryKey: ['connect-advanced-settings'], enabled, queryFn: () => api.get<ConnectAdvancedState>('/settings/connect-advanced'), staleTime: 30_000 });
export function useSetConnectAdvancedSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectAdvancedState, ApiError, { version: number; reason: string; value: ConnectAdvanced }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-advanced', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-advanced-settings'] }); },
  });
}

// ------------------------------------------------------------------ MSG-1 GAP-3 (2895): propose a task from a message
export const useTaskProposals = (threadId: string, enabled = true) =>
  useQuery({ queryKey: ['task-proposals', threadId], enabled, queryFn: () => api.get<TaskProposal[]>(`/messages/threads/${threadId}/task-proposals`) });

export const useProposeTask = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<TaskProposal, ApiError, { id: string; title?: string }>({
    mutationFn: (b) => api.post<TaskProposal>(`/messages/actions/${b.id}/task-proposals`, { body: { title: b.title } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-proposals', threadId] }); },
  });
};

export const useWithdrawTaskProposal = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.post<void>(`/messages/task-proposals/${id}/withdraw`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-proposals', threadId] }); },
  });
};

export const useLinkTaskProposal = (threadId: string) => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string; task_id: string }>({
    mutationFn: (b) => api.post<void>(`/messages/task-proposals/${b.id}/link-task`, { body: { task_id: b.task_id } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-proposals', threadId] }); },
  });
};

/**
 * Connect advanced operational doors (PLATREV-20261213-12/13/15/16/18/19):
 * moderation queue + appeals + repeat offenders (12), eDiscovery search/export
 * + DLP scan (13), project/site channel ensure + lifecycle (15), contextual
 * threads (16), channel analytics (18), message edit history (19). Every door
 * refuses server-side while its sub-switch (or the master) is off; the client
 * only carries shapes, no permission decision lives here.
 */
type ConnectAdvancedResult = Record<string, unknown>;
const advPost = (path: string) => (body: Record<string, unknown>) =>
  api.post<ConnectAdvancedResult>(path, { body });

export const useConnectAdvancedFeatures = (enabled = true) =>
  useQuery({ queryKey: ['connect-advanced-features'], enabled, staleTime: 30_000,
    queryFn: () => api.get<ConnectAdvancedResult>('/connect/advanced/features') });

export function useConnectModeration() {
  const qc = useQueryClient();
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['connect-advanced-reports'] }); };
  return {
    reports: (status = 'open') => api.get<ConnectAdvancedResult>('/connect/advanced/reports', { query: { status } }),
    repeatOffenders: () => api.get<ConnectAdvancedResult>('/connect/advanced/moderation/repeat-offenders'),
    reportMessage: (id: string, category: string, details?: string) =>
      advPost(`/connect/advanced/messages/${id}/report`)({ category, details }).then((r) => { invalidate(); return r; }),
    reportThread: (id: string, category: string, details?: string) =>
      advPost(`/connect/advanced/threads/${id}/report`)({ category, details }).then((r) => { invalidate(); return r; }),
    resolve: (id: string, action: 'hide' | 'restore' | 'dismiss' | 'warn' | 'remove' | 'suspend', note?: string) =>
      advPost(`/connect/advanced/reports/${id}/resolve`)({ action, note }).then((r) => { invalidate(); return r; }),
    appeal: (id: string, reason: string) =>
      advPost(`/connect/advanced/reports/${id}/appeal`)({ reason }).then((r) => { invalidate(); return r; }),
    appealDecide: (id: string, decision: 'upheld' | 'overturned', note?: string) =>
      advPost(`/connect/advanced/reports/${id}/appeal-decide`)({ decision, note }).then((r) => { invalidate(); return r; }),
  };
}

export const connectEdiscovery = {
  search: (scope: Record<string, unknown>, reason?: string) =>
    advPost('/connect/advanced/ediscovery/search')({ scope, reason }),
  export: (scope: Record<string, unknown>, reason?: string) =>
    advPost('/connect/advanced/ediscovery/export')({ scope, reason }),
  dlpScan: (messageId: string) => advPost(`/connect/advanced/messages/${messageId}/dlp-scan`)({}),
};

export const connectProjectChannels = {
  ensure: (siteId: string, memberIds?: string[]) =>
    advPost('/connect/advanced/project-channels/ensure')({ site_id: siteId, member_ids: memberIds }),
  lifecycle: (siteId: string, action: 'sync_members' | 'rename' | 'archive' | 'reopen', extra?: { member_ids?: string[]; name?: string }) =>
    advPost('/connect/advanced/project-channels/lifecycle')({ site_id: siteId, action, ...extra }),
};

export const connectContext = {
  open: (body: Record<string, unknown>) => advPost('/connect/advanced/context/open')(body),
  threads: (q: Record<string, string | undefined> = {}) =>
    api.get<ConnectAdvancedResult>('/connect/advanced/context/threads', { query: q }),
  attach: (threadId: string, body: Record<string, unknown>) =>
    advPost(`/connect/advanced/threads/${threadId}/context`)(body),
  list: (threadId: string) => api.get<ConnectAdvancedResult>(`/connect/advanced/threads/${threadId}/context`),
};

export const connectAnalytics = {
  overview: (days?: number) => api.get<ConnectAdvancedResult>('/connect/advanced/analytics/overview', { query: { days } }),
  thread: (threadId: string, days?: number) =>
    api.get<ConnectAdvancedResult>(`/connect/advanced/threads/${threadId}/analytics`, { query: { days } }),
};

export const connectEditHistory = {
  of: (messageId: string) => api.get<ConnectAdvancedResult>(`/connect/advanced/messages/${messageId}/edit-history`),
  sweep: () => advPost('/connect/advanced/messages/edit-history/sweep')({}),
};
