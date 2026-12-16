import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMovements } from '@/api/warehouse';
import {
  askSiteSignDraft, fetchSiteSignDn, newClientOpId, postSiteSignClaim, postSiteSignClaimStatus, queueSigning, queuedSignings, syncQueuedSignings,
  useCreateSiteSign, useSiteSignClaims, useSiteSignConfig, useSiteSignList, useSiteSignSummary, type SiteSignCreate, type SiteSignDn,
} from '@/api/siteSign';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Table } from '@/components/ui/Table';

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Warehouse > Site Sign (ISDP-04): sign the receipt of a DN at its site - scan barcode/QR per line, photos, GPS geofence,
 * packaging, contract/project/work-order refs, signature; works offline (queued, synced with the same client_op_id). */
export function SiteSignPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const cfg = useSiteSignConfig().data;
  const summary = useSiteSignSummary().data;
  const [status, setStatus] = useState('');
  const list = useSiteSignList(status);
  const claims = useSiteSignClaims();
  const movements = useMovements('posted');
  const dns = (movements.data?.items ?? []).filter((m) => m.record_type === 'te_dn' || m.record_type === 'cw_dn');
  const [dn, setDn] = useState<SiteSignDn | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [dmg, setDmg] = useState<Record<string, string>>({});
  const [scan, setScan] = useState('');
  const [f, setF] = useState({ signer_name: '', signer_role: '', packaging_condition: '', packaging_note: '', vehicle: '', driver: '', contract_ref: '', project_ref: '', work_order_ref: '', shipment_ref: '', task_ref: '', note: '' });
  const [gps, setGps] = useState<{ lat: number; lon: number } | null>(null);
  const [photos, setPhotos] = useState<{ name: string; hash?: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [queued, setQueued] = useState(queuedSignings().length);
  const [ask, setAsk] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const create = useCreateSiteSign();

  useEffect(() => {
    const onOnline = () => { void syncQueuedSignings().then((n) => { setQueued(queuedSignings().length); if (n) toast(t('siteSign.synced', { count: n }), 'ok'); }); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [t, toast]);

  const pickDn = (id: string) => {
    setDn(null); setQty({}); setDmg({});
    if (!id) return;
    void fetchSiteSignDn(id).then((d) => {
      setDn(d);
      setQty(Object.fromEntries(d.lines.map((l) => [l.item_id, String(l.expected_qty)])));
    }).catch((e) => setErr(errText(e, t)));
  };
  const applyScan = (raw: string) => {
    const code = raw.trim().toUpperCase().replace(/^.*[?&]item=/, '').replace(/^ITEM[:=]/, '');
    const line = dn?.lines.find((l) => l.item_code === code);
    if (!line) { setErr(t('siteSign.scan_unknown', { code })); return; }
    setErr(null);
    setQty((q) => ({ ...q, [line.item_id]: String(Math.min(line.expected_qty, (Number(q[line.item_id]) || 0) + 1)) }));
    setScan('');
  };
  const cameraScan = async () => {
    const Detector = (window as unknown as { BarcodeDetector?: new () => { detect: (s: ImageBitmap) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) { setErr(t('siteSign.scan_manual')); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const track = stream.getVideoTracks()[0]!;
      const bmp = await createImageBitmap(await new (window as unknown as { ImageCapture: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> } }).ImageCapture(track).grabFrame());
      const codes = await new Detector().detect(bmp);
      stream.getTracks().forEach((x) => x.stop());
      if (codes[0]) applyScan(codes[0].rawValue); else setErr(t('siteSign.scan_none'));
    } catch { setErr(t('siteSign.scan_manual')); }
  };
  const locate = () => navigator.geolocation?.getCurrentPosition(
    (p) => setGps({ lat: p.coords.latitude, lon: p.coords.longitude }),
    () => setErr(t('siteSign.gps_denied')), { enableHighAccuracy: true, timeout: 15000 });
  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const next = [...photos];
    for (const file of [...files].slice(0, 20 - next.length)) next.push({ name: file.name, hash: await sha256(`${file.name}:${file.size}:${file.lastModified}`) });
    setPhotos(next);
  };
  const submit = async () => {
    if (!dn) return;
    const sig = canvas.current && canvas.current.toDataURL().length > 2000 ? await sha256(canvas.current.toDataURL()) : undefined;
    const body: SiteSignCreate = {
      movement_id: dn.movement_id, signer_name: f.signer_name.trim(), client_op_id: newClientOpId(),
      ...(f.signer_role ? { signer_role: f.signer_role } : {}), ...(sig ? { signature_hash: sig } : {}),
      ...(gps ? { gps_lat: gps.lat, gps_lon: gps.lon } : {}),
      ...(f.packaging_condition ? { packaging_condition: f.packaging_condition } : {}),
      ...(f.packaging_note ? { packaging_note: f.packaging_note } : {}), ...(f.vehicle ? { vehicle: f.vehicle } : {}),
      ...(f.driver ? { driver: f.driver } : {}), ...(f.contract_ref ? { contract_ref: f.contract_ref } : {}),
      ...(f.project_ref ? { project_ref: f.project_ref } : {}), ...(f.work_order_ref ? { work_order_ref: f.work_order_ref } : {}),
      ...(f.shipment_ref ? { shipment_ref: f.shipment_ref } : {}), ...(f.task_ref ? { task_ref: f.task_ref } : {}),
      ...(photos.length ? { photos } : {}), ...(f.note ? { note: f.note } : {}),
      lines: dn.lines.map((l) => ({ item_id: l.item_id, barcode: l.item_code, received_qty: Number(qty[l.item_id]) || 0, damaged_qty: Number(dmg[l.item_id]) || 0 })),
    };
    if (!navigator.onLine) { queueSigning(body); setQueued(queuedSignings().length); toast(t('siteSign.queued'), 'ok'); return; }
    create.mutate(body, {
      onSuccess: () => { toast(t('siteSign.saved'), 'ok'); setDn(null); },
      onError: (e) => setErr(errText(e, t)),
    });
  };
  const runAsk = () => void askSiteSignDraft(ask).then((d) => {
    if (d.signer_name) setF((x) => ({ ...x, signer_name: d.signer_name! }));
    if (d.packaging_condition) setF((x) => ({ ...x, packaging_condition: d.packaging_condition! }));
    toast(t('siteSign.ask_draft_ready', { dn: d.dn_no ?? '-' }), 'ok');
  }).catch((e) => setErr(errText(e, t)));

  if (cfg && !cfg.enabled) return <p className="p-6 text-center text-mute" data-testid="site-sign-off">{t('siteSign.off')}</p>;
  return (
    <div data-testid="site-sign">
      <p className="mb-2 text-sm text-mute">{t('siteSign.note')}</p>
      {summary && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="site-sign-summary">
          {(['pending_dns', 'signed_today', 'partial', 'discrepancy', 'outside_geofence', 'no_gps', 'open_claims', 'boq_over'] as const).map((k) => (
            <div key={k} className="card p-3"><div className="text-xl font-bold">{summary[k]}</div><div className="text-xs text-mute">{t(`siteSign.sum_${k}`)}</div></div>
          ))}
        </div>
      )}
      {queued > 0 && (
        <p className="mb-3 text-sm" data-testid="site-sign-queued">{t('siteSign.queued_count', { count: queued })}
          <button className="btn ms-2" onClick={() => void syncQueuedSignings().then(() => setQueued(queuedSignings().length))}>{t('siteSign.sync')}</button></p>
      )}
      <div className="card mb-3 space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('siteSign.dn')}
            <select className="input mt-1 font-normal" data-testid="site-sign-dn" defaultValue="" onChange={(e) => pickDn(e.target.value)}>
              <option value="" />{dns.map((m) => <option key={m.id} value={m.id}>{m.doc_no ?? m.id.slice(0, 8)} - {m.site_code ?? ''}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('siteSign.ask')}
            <input className="input mt-1 font-normal" data-testid="site-sign-ask" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={t('siteSign.ask_hint')} /></label>
          <button className="btn" data-testid="site-sign-ask-run" disabled={!ask.trim()} onClick={runAsk}>{t('siteSign.ask_run')}</button>
        </div>
        {dn && (
          <>
            <p className="text-sm" data-testid="site-sign-dn-head"><b className="mono">{dn.dn_no ?? dn.movement_id.slice(0, 8)}</b> - {dn.site_code}
              {dn.receipts.length > 0 && <span className="chip ms-2">{t('siteSign.already', { count: dn.receipts.length })}</span>}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm font-semibold">{t('siteSign.scan')}
                <input className="input mt-1 font-normal" data-testid="site-sign-scan" value={scan} onChange={(e) => setScan(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') applyScan(scan); }} placeholder={t('siteSign.scan_hint')} /></label>
              <button className="btn" data-testid="site-sign-camera" onClick={() => void cameraScan()}>{t('siteSign.camera')}</button>
              <button className="btn" data-testid="site-sign-gps" onClick={locate}>{gps ? t('siteSign.gps_ok') : t('siteSign.gps')}</button>
              <label className="btn cursor-pointer">{t('siteSign.photos', { count: photos.length })}
                <input type="file" accept="image/*" capture="environment" multiple className="hidden" data-testid="site-sign-photos" onChange={(e) => void addPhotos(e.target.files)} /></label>
            </div>
            <div className="overflow-x-auto"><Table className="w-full text-sm">
              <thead><tr className="border-b border-line bg-card2 text-mute">
                {[t('wh.code'), t('siteSign.expected'), t('siteSign.boq'), t('siteSign.received'), t('siteSign.damaged')].map((h) => <th key={h} className="px-3 py-2 text-start font-semibold">{h}</th>)}
              </tr></thead>
              <tbody>{dn.lines.map((l) => (
                <tr key={l.item_id} className="border-b border-line" data-testid={`site-sign-line-${l.item_code}`}>
                  <td className="px-3 py-2"><b className="mono">{l.item_code}</b> {l.item_name}</td>
                  <td className="px-3 py-2">{l.expected_qty}</td>
                  <td className="px-3 py-2">{l.boq_contract_qty == null ? '-' : `${l.boq_received_before ?? 0} / ${l.boq_contract_qty}`}</td>
                  <td className="px-3 py-2"><input type="number" min={0} step="any" className="input w-28" aria-label={t('siteSign.received')} value={qty[l.item_id] ?? ''} onChange={(e) => setQty({ ...qty, [l.item_id]: e.target.value })} /></td>
                  <td className="px-3 py-2"><input type="number" min={0} step="any" className="input w-28" aria-label={t('siteSign.damaged')} value={dmg[l.item_id] ?? ''} onChange={(e) => setDmg({ ...dmg, [l.item_id]: e.target.value })} /></td>
                </tr>))}
              </tbody></Table></div>
            <div className="grid gap-2 sm:grid-cols-3">
              {(['signer_name', 'signer_role', 'contract_ref', 'project_ref', 'work_order_ref', 'shipment_ref', 'task_ref', 'vehicle', 'driver'] as const).map((k) => (
                <label key={k} className="text-sm font-semibold">{t(`siteSign.${k}`)}
                  <input className="input mt-1 font-normal" data-testid={`site-sign-${k}`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
              ))}
              <label className="text-sm font-semibold">{t('siteSign.packaging_condition')}
                <select className="input mt-1 font-normal" data-testid="site-sign-packaging" value={f.packaging_condition} onChange={(e) => setF({ ...f, packaging_condition: e.target.value })}>
                  <option value="" />{['good', 'damaged', 'opened', 'wet', 'missing'].map((c) => <option key={c} value={c}>{t(`siteSign.pkg_${c}`)}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('siteSign.note_label')}
                <input className="input mt-1 font-normal" data-testid="site-sign-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
            </div>
            <div>
              <p className="mb-1 text-sm font-semibold">{t('siteSign.signature')}</p>
              <canvas ref={canvas} width={480} height={140} data-testid="site-sign-canvas" className="w-full max-w-md touch-none rounded border border-line bg-card2"
                onPointerDown={(e) => { drawing.current = true; const c = canvas.current!.getContext('2d')!; c.beginPath(); c.moveTo(e.nativeEvent.offsetX, e.nativeEvent.offsetY); }}
                onPointerMove={(e) => { if (!drawing.current) return; const c = canvas.current!.getContext('2d')!; c.lineTo(e.nativeEvent.offsetX, e.nativeEvent.offsetY); c.stroke(); }}
                onPointerUp={() => { drawing.current = false; }} />
            </div>
            {err && <p role="alert" className="text-sm text-lateInk">{err}</p>}
            <button className="btn btn-primary" data-testid="site-sign-submit" disabled={!f.signer_name.trim() || create.isPending} onClick={() => void submit()}>{t('siteSign.sign')}</button>
          </>
        )}
      </div>
      <div className="mb-3 flex items-center gap-3">
        <select className="input w-auto" aria-label={t('wh.status')} data-testid="site-sign-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('siteSign.all')}</option>
          {['signed', 'partial', 'discrepancy'].map((s) => <option key={s} value={s}>{t(`siteSign.st_${s}`)}</option>)}
        </select>
      </div>
      <div className="card overflow-x-auto"><Table className="w-full text-sm">
        <thead><tr className="border-b border-line bg-card2 text-mute">
          {['pod', 'dn', 'site', 'status', 'signer', 'geo', 'when'].map((c) => <th key={c} className="px-3 py-2 text-start font-semibold">{t(`siteSign.col_${c}`)}</th>)}
        </tr></thead>
        <tbody data-testid="site-sign-list">
          {(list.data?.items ?? []).map((r) => (
            <tr key={r.id} className="border-b border-line" data-testid={`site-sign-${r.pod_no}`}>
              <td className="mono px-3 py-2 font-bold">{r.pod_no}</td><td className="mono px-3 py-2">{r.dn_no ?? '-'}</td>
              <td className="px-3 py-2">{r.site_code}</td><td className="px-3 py-2">{t(`siteSign.st_${r.status}`)}</td>
              <td className="px-3 py-2">{r.signer_name}</td>
              <td className={`px-3 py-2 ${r.geofence_result === 'outside' ? 'text-lateInk' : ''}`}>{t(`siteSign.geo_${r.geofence_result}`)}{r.distance_m !== null ? ` (${r.distance_m} m)` : ''}</td>
              <td className="px-3 py-2">{new Date(r.signed_at).toLocaleString()}</td>
              <td className="px-3 py-2"><button type="button" className="btn" data-testid={`site-sign-raise-claim-${r.pod_no}`} onClick={() => { void postSiteSignClaim({ receipt_id: r.id, description: t('siteSign.claim_manual'), client_op_id: newClientOpId() }).then(() => claims.refetch()).catch((e: unknown) => setErr(errText(e, t))); }}>{t('siteSign.claim_raise')}</button></td>
            </tr>
          ))}
        </tbody></Table>
        {list.isSuccess && !list.data?.items.length && <p className="p-6 text-center text-mute" data-testid="site-sign-empty">{t('siteSign.empty')}</p>}
      </div>
      {(claims.data?.items.length ?? 0) > 0 && (
        <div className="card mt-3 overflow-x-auto" data-testid="site-sign-claims"><Table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-card2 text-mute">
            {[t('siteSign.claim'), t('siteSign.col_pod'), t('siteSign.col_site'), t('siteSign.claim_kind'), t('siteSign.claim_qty'), t('wh.status')].map((h) => <th key={h} className="px-3 py-2 text-start font-semibold">{h}</th>)}
          </tr></thead>
          <tbody>{claims.data!.items.map((c) => (
            <tr key={c.id} className="border-b border-line" data-testid={`site-sign-${c.claim_no}`}>
              <td className="mono px-3 py-2 font-bold">{c.claim_no}</td><td className="mono px-3 py-2">{c.pod_no ?? '-'}</td>
              <td className="px-3 py-2">{c.site_code ?? '-'}</td><td className="px-3 py-2">{t(`siteSign.claim_${c.kind}`)}</td>
              <td className="px-3 py-2">{c.qty_claimed}</td><td className="px-3 py-2">{t(`siteSign.claim_st_${c.status}`)}</td>
              <td className="px-3 py-2">{c.status === 'open' && <button type="button" className="btn" data-testid={`site-sign-claim-ack-${c.claim_no}`} onClick={() => { void postSiteSignClaimStatus(c.id, { status: 'acknowledged' }).then(() => claims.refetch()).catch((e: unknown) => setErr(errText(e, t))); }}>{t('siteSign.claim_ack')}</button>}
              {(c.status === 'open' || c.status === 'acknowledged') && <button type="button" className="btn" data-testid={`site-sign-claim-resolve-${c.claim_no}`} onClick={() => { void postSiteSignClaimStatus(c.id, { status: 'resolved' }).then(() => claims.refetch()).catch((e: unknown) => setErr(errText(e, t))); }}>{t('siteSign.claim_resolve')}</button>}</td>
            </tr>))}</tbody></Table></div>
      )}
    </div>
  );
}
