import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FT-35 (proposal-only autonomous agents) and FT-41 (chat channels and calls), migration 8060: the collaboration switches, the agents and their proposals, the channels, their messages and the call sessions. */
export type CollabKey = 'canvas' | 'template_gallery' | 'chat_channels' | 'video_comments' | 'calls' | 'autonomous_agents';
export type CollabSetting = { key: CollabKey; enabled: boolean; config: Record<string, unknown>; updated_at: string };
export type Agent = { id: string; name: string; description: string; trigger_kind: 'manual' | 'schedule' | 'event'; schedule: string | null; instructions: string; enabled: boolean; version: number };
export type Proposal = { id: string; agent_id: string; title: string; action: Record<string, unknown>; rationale: string; status: 'pending' | 'approved' | 'rejected'; decided_by: string | null; decided_at: string | null };
export type AgentList = { enabled: boolean; items: Agent[]; proposals: Proposal[] };
export type Channel = { id: string; name: string; topic: string; visibility: 'public' | 'private'; archived: boolean; member: boolean };
export type ChannelMessage = { id: string; channel_id: string; author_id: string; parent_id: string | null; body: string; created_at: string };
export type CallSession = { id: string; channel_id: string; provider: string; join_url: string | null; status: 'requested' | 'active' | 'ended' };

const BASE = '/collaboration';

export const useCollabSettings = () => useQuery({ queryKey: ['collab-settings'], queryFn: () => api.get<{ items: CollabSetting[] }>(`${BASE}/settings`).then((r) => r.items) });
export function useSaveCollabSetting() {
  const qc = useQueryClient();
  return useMutation<CollabSetting, ApiError, { key: CollabKey; enabled: boolean; reason: string }>({
    mutationFn: ({ key, ...body }) => api.put(`${BASE}/settings/${key}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['collab-settings'] }); void qc.invalidateQueries({ queryKey: ['collab-agents'] }); void qc.invalidateQueries({ queryKey: ['collab-channels'] }); },
  });
}

export const useAgents = () => useQuery({ queryKey: ['collab-agents'], queryFn: () => api.get<AgentList>(`${BASE}/agents`) });
export type AgentInput = { name: string; description: string; trigger_kind: Agent['trigger_kind']; schedule?: string; instructions: string; enabled: boolean; reason: string };
export function useSaveAgent() {
  const qc = useQueryClient();
  return useMutation<Agent, ApiError, { id?: string; version?: number; body: AgentInput }>({
    mutationFn: ({ id, version, body }) => (id ? api.put(`${BASE}/agents/${id}`, { body, version }) : api.post(`${BASE}/agents`, { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-agents'] }),
  });
}
export function useCreateProposal(agentId: string) {
  const qc = useQueryClient();
  return useMutation<Proposal, ApiError, { title: string; action: Record<string, unknown>; rationale: string }>({
    mutationFn: (body) => api.post(`${BASE}/agents/${agentId}/proposals`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-agents'] }),
  });
}
export function useDecideProposal() {
  const qc = useQueryClient();
  return useMutation<Proposal, ApiError, { id: string; decision: 'approved' | 'rejected'; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/proposals/${id}/decide`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-agents'] }),
  });
}

export const useChannels = () => useQuery({ queryKey: ['collab-channels'], queryFn: () => api.get<{ items: Channel[] }>(`${BASE}/channels`).then((r) => r.items) });
export function useSaveChannel() {
  const qc = useQueryClient();
  return useMutation<Channel, ApiError, { id?: string; name: string; topic: string; visibility: 'public' | 'private'; reason: string }>({
    mutationFn: ({ id, ...body }) => (id ? api.put(`${BASE}/channels/${id}`, { body }) : api.post(`${BASE}/channels`, { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-channels'] }),
  });
}
export function useJoinChannel() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, string>({ mutationFn: (id) => api.post(`${BASE}/channels/${id}/join`), onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-channels'] }) });
}
export const useChannelMessages = (id: string | null) =>
  useQuery({ queryKey: ['collab-messages', id], enabled: !!id, refetchInterval: 15000, queryFn: () => api.get<{ items: ChannelMessage[] }>(`${BASE}/channels/${id}/messages`).then((r) => r.items) });
export function usePostMessage(id: string) {
  const qc = useQueryClient();
  return useMutation<ChannelMessage, ApiError, { body: string; parent_id?: string }>({
    mutationFn: (body) => api.post(`${BASE}/channels/${id}/messages`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-messages', id] }),
  });
}
export const useStartCall = (id: string) => useMutation<CallSession, ApiError, { provider: string; join_url?: string; reason: string }>({ mutationFn: (body) => api.post(`${BASE}/channels/${id}/calls`, { body }) });
export const useEndCall = () => useMutation<CallSession, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, ...body }) => api.post(`${BASE}/calls/${id}/end`, { body }) });
