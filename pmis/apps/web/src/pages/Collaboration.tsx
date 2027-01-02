import { ChevronDown, ChevronRight, Check, MapPin, Network, Plus, RotateCcw, Trash2, Video } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useCanvasOps, useCanvases, useCollaborationSettings, useVideoCommentOps, useVideoComments, type Canvas, type MindDocument, type MindNode, type VideoComment } from '@/api/collaboration';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const emptyDoc = (root: string): MindDocument => ({ nodes: [{ id: 'n1', text: root, parent_id: null }], edges: [] });
const asDoc = (d: unknown): MindDocument => {
  const o = (d ?? {}) as Partial<MindDocument>;
  return { nodes: Array.isArray(o.nodes) ? o.nodes : [], edges: Array.isArray(o.edges) ? o.edges : [] };
};
/** The edges always follow the parent links, so the saved document stays one tree. */
const withEdges = (nodes: MindNode[]): MindDocument => ({ nodes, edges: nodes.filter((n) => n.parent_id).map((n) => ({ from: n.parent_id as string, to: n.id })) });
export const fmtMs = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** "1:05" or "65" (seconds) to milliseconds; null when it is not a time. */
export const parseMs = (v: string): number | null => {
  const m = /^(?:(\d+):)?(\d+)$/.exec(v.trim());
  if (!m) return null;
  return ((m[1] ? Number(m[1]) * 60 : 0) + Number(m[2])) * 1000;
};

function Tree({ nodes, parent, depth, onChange, ro }: { nodes: MindNode[]; parent: string | null; depth: number; onChange: (n: MindNode[]) => void; ro: boolean }) {
  const { t } = useTranslation();
  const kids = nodes.filter((n) => n.parent_id === parent);
  const patch = (id: string, p: Partial<MindNode>) => onChange(nodes.map((n) => (n.id === id ? { ...n, ...p } : n)));
  const add = (pid: string) => onChange([...nodes, { id: `n${Date.now().toString(36)}${nodes.length}`, text: t('collab.new_node'), parent_id: pid }]);
  const drop = (id: string) => {
    const gone = new Set([id]);
    for (let grew = true; grew;) { grew = false; for (const n of nodes) if (n.parent_id && gone.has(n.parent_id) && !gone.has(n.id)) { gone.add(n.id); grew = true; } }
    onChange(nodes.filter((n) => !gone.has(n.id)));
  };
  return (
    <ul className={depth ? 'ms-5 border-s border-line ps-3' : ''}>
      {kids.map((n) => {
        const has = nodes.some((c) => c.parent_id === n.id);
        return (
          <li key={n.id} className="py-1" data-testid={`mm-node-${n.id}`}>
            <div className="flex items-center gap-1">
              <button type="button" className="btn btn-ghost p-1" aria-label={n.collapsed ? t('collab.expand') : t('collab.collapse')} disabled={!has} onClick={() => patch(n.id, { collapsed: !n.collapsed })}>
                {n.collapsed ? <ChevronRight size={14} aria-hidden className="rtl:rotate-180" /> : <ChevronDown size={14} aria-hidden />}
              </button>
              <input className="input h-8 max-w-sm" aria-label={t('collab.node_text')} data-testid={`mm-text-${n.id}`} readOnly={ro} maxLength={200} value={n.text} onChange={(e) => patch(n.id, { text: e.target.value })} />
              {!ro && <button type="button" className="btn btn-ghost p-1" aria-label={t('collab.add_child')} data-testid={`mm-add-${n.id}`} onClick={() => add(n.id)}><Plus size={14} aria-hidden /></button>}
              {!ro && parent !== null && <button type="button" className="btn btn-ghost p-1" aria-label={t('collab.delete_node')} data-testid={`mm-del-${n.id}`} onClick={() => drop(n.id)}><Trash2 size={14} aria-hidden /></button>}
            </div>
            {has && !n.collapsed && <Tree nodes={nodes} parent={n.id} depth={depth + 1} onChange={onChange} ro={ro} />}
          </li>
        );
      })}
    </ul>
  );
}

function MindMaps() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCanvases(), ops = useCanvasOps();
  const [sel, setSel] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<{ title: string; visibility: 'private' | 'shared'; nodes: MindNode[] } | null>(null);
  const [ask, setAsk] = useState<'save' | 'delete' | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="collab-loading" />;
  const maps = q.data.items.filter((c) => c.kind === 'mind_map');
  const cur: Canvas | undefined = sel && sel !== 'new' ? maps.find((c) => c.id === sel) : undefined;
  const open = (c: Canvas) => { setSel(c.id); setDraft({ title: c.title, visibility: c.visibility as 'private' | 'shared', nodes: asDoc(c.document).nodes }); };
  const start = () => { setSel('new'); setDraft({ title: '', visibility: 'private', nodes: emptyDoc(t('collab.root_node')).nodes }); };
  const err = ops.save.isError ? ops.save.error : ops.create.isError ? ops.create.error : ops.remove.isError ? ops.remove.error : null;
  const done = () => { toast(t('settings.audited')); setAsk(null); };
  const body = draft && { kind: 'mind_map' as const, title: draft.title.trim(), visibility: draft.visibility, document: withEdges(draft.nodes) };
  return (
    <div className="grid gap-4 md:grid-cols-[16rem_1fr]" data-testid="collab-mindmaps">
      <aside className="space-y-2">
        <button className="btn btn-accent w-full" data-testid="mm-new" onClick={start}><Plus size={14} aria-hidden /> {t('collab.new_map')}</button>
        {maps.length === 0 && <p className="text-sm text-mute" data-testid="mm-empty">{t('collab.no_maps')}</p>}
        <ul className="space-y-1">
          {maps.map((c) => (
            <li key={c.id}><button className={`btn w-full justify-start ${sel === c.id ? 'btn-accent' : ''}`} data-testid={`mm-open-${c.id}`} onClick={() => open(c)}>{c.title}</button></li>
          ))}
        </ul>
      </aside>
      <section className="card space-y-3 p-4">
        {!draft ? <p className="text-mute">{t('collab.pick_map')}</p> : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm">{t('collab.map_title')}
                <input className="input" data-testid="mm-title" maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
              <label className="text-sm">{t('collab.visibility')}
                <select className="input" data-testid="mm-visibility" value={draft.visibility} onChange={(e) => setDraft({ ...draft, visibility: e.target.value as 'private' | 'shared' })}>
                  <option value="private">{t('collab.private')}</option><option value="shared">{t('collab.shared')}</option></select></label>
              {cur && <span className="text-xs text-mute" data-testid="mm-version">{t('collab.version', { n: cur.version })}</span>}
            </div>
            <Tree nodes={draft.nodes} parent={null} depth={0} onChange={(nodes) => setDraft({ ...draft, nodes })} ro={false} />
            <div className="flex gap-2">
              <button className="btn btn-accent" data-testid="mm-save" disabled={!draft.title.trim()} onClick={() => setAsk('save')}>{t('common.save')}</button>
              {cur && <button className="btn" data-testid="mm-delete" onClick={() => setAsk('delete')}>{t('collab.delete_map')}</button>}
            </div>
          </>
        )}
      </section>
      {ask && draft && body && (
        <FormDialog open onClose={() => setAsk(null)} testid="mm-dialog" title={ask === 'save' ? t('collab.save_map') : t('collab.delete_map')} danger={ask === 'delete'}
          busy={ops.save.isPending || ops.create.isPending || ops.remove.isPending} error={err ? errText(err, t) : null}
          onSubmit={(reason) => {
            if (ask === 'delete' && cur) ops.remove.mutate({ id: cur.id, reason }, { onSuccess: () => { setSel(null); setDraft(null); done(); } });
            else if (cur) ops.save.mutate({ id: cur.id, version: cur.version, body: { ...body, reason } }, { onSuccess: (c) => { open(c); done(); } });
            else ops.create.mutate({ ...body, reason }, { onSuccess: (c) => { open(c); done(); } });
          }}>
          <p className="text-sm text-mute">{ask === 'save' ? t('collab.save_note') : t('collab.delete_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}

function VideoComments() {
  const { t } = useTranslation();
  const toast = useToast();
  const [ref, setRef] = useState('');
  const [at, setAt] = useState('0:00');
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<string | null>(null);
  const [toggle, setToggle] = useState<VideoComment | null>(null);
  const [showResolved, setShowResolved] = useState(true);
  const q = useVideoComments(ref.trim()), ops = useVideoCommentOps();
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const roots = items.filter((c) => !c.parent_id && (showResolved || !c.resolved));
  const ms = parseMs(at);
  const ready = ref.trim().length > 0 && text.trim().length > 0 && (reply !== null || ms !== null);
  const send = () => {
    const parent = items.find((c) => c.id === reply);
    ops.create.mutate({ media_ref: ref.trim(), timestamp_ms: parent ? parent.timestamp_ms : ms ?? 0, body: text.trim(), ...(parent ? { parent_id: parent.id } : pin ? { pin_x: pin.x, pin_y: pin.y } : {}) },
      { onSuccess: () => { setText(''); setPin(null); setReply(null); } });
  };
  return (
    <div className="space-y-3" data-testid="collab-video">
      <label className="block text-sm">{t('collab.media_ref')}
        <input className="input" data-testid="vc-ref" maxLength={300} placeholder={t('collab.media_ref_hint')} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
      {ref.trim() && !q.data && <QueryFallback queries={[q]} testid="vc-loading" />}
      {ref.trim() && q.data && (
        <>
          <div className="grid gap-4 md:grid-cols-[1fr_20rem]">
            <section className="card space-y-2 p-4">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vc-show-resolved" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />{t('collab.show_resolved')}</label>
              {roots.length === 0 && <p className="text-sm text-mute" data-testid="vc-empty">{t('collab.no_comments')}</p>}
              <ul className="space-y-3">
                {roots.map((c) => (
                  <li key={c.id} className={c.resolved ? 'opacity-60' : ''} data-testid={`vc-${c.id}`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-mute">
                      <span className="badge" data-testid={`vc-time-${c.id}`}>{fmtMs(c.timestamp_ms)}</span>
                      {c.pin_x != null && c.pin_y != null && <span className="flex items-center gap-1"><MapPin size={12} aria-hidden />{Math.round(c.pin_x * 100)}%, {Math.round(c.pin_y * 100)}%</span>}
                      {c.resolved && <span>{t('collab.resolved')}</span>}
                    </div>
                    <p className="text-sm">{c.body}</p>
                    {items.filter((r) => r.parent_id === c.id).map((r) => <p key={r.id} className="ms-5 border-s border-line ps-2 text-sm" data-testid={`vc-reply-${r.id}`}>{r.body}</p>)}
                    <div className="flex gap-2 text-xs">
                      <button className="btn btn-ghost" data-testid={`vc-reply-btn-${c.id}`} onClick={() => setReply(c.id)}>{t('collab.reply')}</button>
                      <button className="btn btn-ghost" data-testid={`vc-resolve-${c.id}`} onClick={() => setToggle(c)}>
                        {c.resolved ? <><RotateCcw size={12} aria-hidden /> {t('collab.reopen')}</> : <><Check size={12} aria-hidden /> {t('collab.resolve')}</>}</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card space-y-2 p-4">
              {reply ? (
                <p className="text-sm">{t('collab.replying')} <button className="btn btn-ghost" onClick={() => setReply(null)}>{t('common.cancel')}</button></p>
              ) : (
                <>
                  <label className="block text-sm">{t('collab.at_time')}
                    <input className="input" data-testid="vc-time" value={at} onChange={(e) => setAt(e.target.value)} aria-invalid={ms === null} /></label>
                  <div role="button" tabIndex={0} aria-label={t('collab.pin_area')} data-testid="vc-frame" className="relative aspect-video cursor-crosshair rounded border border-line bg-surface-2"
                    onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPin({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') setPin({ x: 0.5, y: 0.5 }); }}>
                    {pin && <MapPin size={16} aria-hidden className="absolute -translate-x-1/2 -translate-y-full text-accent" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }} />}
                  </div>
                  {pin && <button className="btn btn-ghost text-xs" data-testid="vc-unpin" onClick={() => setPin(null)}>{t('collab.remove_pin')}</button>}
                </>
              )}
              <textarea className="input" rows={3} data-testid="vc-body" maxLength={4000} aria-label={t('collab.comment')} value={text} onChange={(e) => setText(e.target.value)} />
              {ops.create.isError && <p className="text-sm text-danger" role="alert">{errText(ops.create.error, t)}</p>}
              <button className="btn btn-accent" data-testid="vc-send" disabled={!ready || ops.create.isPending} onClick={send}>{t('collab.post')}</button>
            </section>
          </div>
        </>
      )}
      {toggle && (
        <FormDialog open onClose={() => setToggle(null)} testid="vc-dialog" title={toggle.resolved ? t('collab.reopen') : t('collab.resolve')} busy={ops.resolve.isPending} error={ops.resolve.isError ? errText(ops.resolve.error, t) : null}
          onSubmit={(reason) => ops.resolve.mutate({ id: toggle.id, resolved: !toggle.resolved, reason }, { onSuccess: () => { toast(t('settings.audited')); setToggle(null); } })}>
          <p className="text-sm text-mute">{toggle.body}</p>
        </FormDialog>
      )}
    </div>
  );
}

/** Collaboration lane (migration 8060): mind maps and comments pinned on a video. Each part shows only while an administrator keeps its switch on (Settings > Screens > Collaboration). */
export function Collaboration() {
  const { t } = useTranslation();
  const me = useMe(true);
  const sw = useCollaborationSettings();
  const [tab, setTab] = useState<'maps' | 'video'>('maps');
  if (!sw.data) return <QueryFallback queries={[sw]} testid="collab-loading" />;
  const on = (k: string) => sw.data.items.find((i) => i.key === k)?.enabled ?? false;
  const tabs = [on('canvas') && { k: 'maps' as const, label: t('collab.tab_maps'), icon: Network }, on('video_comments') && { k: 'video' as const, label: t('collab.tab_video'), icon: Video }].filter(Boolean) as { k: 'maps' | 'video'; label: string; icon: typeof Network }[];
  const active = tabs.find((x) => x.k === tab) ?? tabs[0];
  return (
    <div className="space-y-3" data-testid="page-collaboration">
      <div><h2 className="text-lg font-bold">{t('collab.title')}</h2><p className="text-mute">{t('collab.subtitle')}</p></div>
      {!active ? (
        <p className="card p-4 text-mute" data-testid="collab-off">{me.data?.is_system_admin ? t('collab.all_off_admin') : t('collab.all_off')}</p>
      ) : (
        <>
          <div className="flex gap-2" role="tablist">
            {tabs.map((x) => <button key={x.k} role="tab" aria-selected={active.k === x.k} className={`btn ${active.k === x.k ? 'btn-accent' : ''}`} data-testid={`collab-tab-${x.k}`} onClick={() => setTab(x.k)}><x.icon size={14} aria-hidden /> {x.label}</button>)}
          </div>
          {active.k === 'maps' ? <MindMaps /> : <VideoComments />}
        </>
      )}
    </div>
  );
}
