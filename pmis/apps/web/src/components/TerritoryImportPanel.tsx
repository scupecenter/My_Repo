import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

interface TerritoryState {
  territory: { name: string; bounds: { lat_min: number; lat_max: number; lon_min: number; lon_max: number }; outline: unknown; projection_note: string; centre: { lat: number; lon: number } };
  cfg: { enabled: boolean };
  batches: { id: string; filename: string; format: string; feature_count: number; state: string; created_at: string }[];
  kpi: { features: number; batches: number };
}
interface Preview { format: string; total: number; inside_territory: number; outside_territory: number; errors: string[] }

const toBase64 = async (file: File): Promise<string> => {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buf.length; i += 32768) binary += String.fromCharCode(...buf.subarray(i, i + 32768));
  return btoa(binary);
};

/** FEAT-04: territory bounds/outline from Settings, network-file import with preview and rollback by batch. */
export function TerritoryImportPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['gis', 'territory'], queryFn: () => api.get<TerritoryState>('/gis/territory') });
  const [name, setName] = useState('');
  const [bounds, setBounds] = useState('');
  const [outline, setOutline] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [dialog, setDialog] = useState<'territory' | 'import' | string | null>(null);
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['gis', 'territory'] }); };
  const saveTerritory = useMutation<unknown, ApiError, { reason: string }>({
    mutationFn: ({ reason }) => {
      const [latMin, latMax, lonMin, lonMax] = bounds.split(',').map(Number);
      return api.put('/gis/territory', { body: { reason, territory: {
        name: name || q.data?.territory.name,
        bounds: bounds ? { lat_min: latMin, lat_max: latMax, lon_min: lonMin, lon_max: lonMax } : q.data?.territory.bounds,
        outline: outline ? JSON.parse(outline) as unknown : q.data?.territory.outline ?? null,
        projection_note: q.data?.territory.projection_note ?? '',
        centre: q.data?.territory.centre,
      } } });
    },
    onSettled: invalidate,
  });
  const previewImport = useMutation<Preview, ApiError, void>({
    mutationFn: async () => api.post('/gis/import/preview', { body: { filename: file?.name ?? '', content_base64: file ? await toBase64(file) : '' } }),
    onSuccess: setPreview,
  });
  const commitImport = useMutation<unknown, ApiError, { reason: string }>({
    mutationFn: async ({ reason }) => api.post('/gis/import', { body: { filename: file?.name ?? '', content_base64: file ? await toBase64(file) : '', reason } }),
    onSettled: invalidate,
  });
  const rollback = useMutation<unknown, ApiError, { batch: string; reason: string }>({
    mutationFn: ({ batch, reason }) => api.post(`/gis/import/${batch}/rollback`, { body: { reason } }),
    onSettled: invalidate,
  });
  const d = q.data;
  const busy = saveTerritory.isPending || commitImport.isPending || rollback.isPending;
  const error = saveTerritory.error ?? commitImport.error ?? rollback.error ?? previewImport.error;
  return (
    <section className="card space-y-3 p-4" data-testid="feat04-panel">
      <div><h2 className="font-bold">{t('feat04.title')}</h2><p className="text-sm text-mute">{t('feat04.note')}</p></div>
      {d && <p className="text-sm">{t('feat04.state', { name: d.territory.name, bounds: `${d.territory.bounds.lat_min}..${d.territory.bounds.lat_max}, ${d.territory.bounds.lon_min}..${d.territory.bounds.lon_max}`, features: d.kpi.features, batches: d.kpi.batches, enabled: d.cfg.enabled ? t('feat04.on') : t('feat04.off') })}</p>}
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('feat04.name')}<input className="input mt-1 block w-44" data-testid="feat04-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-sm">{t('feat04.bounds')}<input className="input mt-1 block w-64" data-testid="feat04-bounds" value={bounds} dir="ltr" placeholder="18,34.5,8,26" onChange={(e) => setBounds(e.target.value)} /></label>
      </div>
      <label className="block text-sm">{t('feat04.outline')}
        <textarea className="input mt-1 block w-full" data-testid="feat04-outline" rows={3} dir="ltr" value={outline} onChange={(e) => setOutline(e.target.value)} />
      </label>
      <button type="button" className="btn" data-testid="feat04-save" onClick={() => setDialog('territory')}>{t('feat04.save')}</button>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{t('feat04.file')}
          <input type="file" className="mt-1 block" data-testid="feat04-file" accept=".kml,.kmz,.geojson,.json,.gpx,.zip"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
        </label>
        <button type="button" className="btn" data-testid="feat04-preview" disabled={!file || previewImport.isPending} onClick={() => previewImport.mutate()}>{t('feat04.preview')}</button>
        <button type="button" className="btn btn-accent" data-testid="feat04-import" disabled={!file || !preview} onClick={() => setDialog('import')}>{t('feat04.import')}</button>
      </div>
      {preview && <p className="text-sm">{t('feat04.preview_line', { format: preview.format, total: preview.total, inside: preview.inside_territory, outside: preview.outside_territory })}</p>}
      {d && d.batches.length > 0 && (
        <ul className="space-y-1 text-sm">
          {d.batches.map((b) => (
            <li key={b.id} className="flex items-center gap-3">
              <span>{b.filename} · {b.format} · {b.feature_count} · {b.state}</span>
              {b.state === 'committed' && (
                <button type="button" className="btn" data-testid={`feat04-rollback-${b.id}`} onClick={() => setDialog(b.id)}>{t('feat04.rollback')}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {dialog && (
        <FormDialog open onClose={() => setDialog(null)} testid="feat04-dialog" title={t('feat04.title')}
          busy={busy} error={error ? errText(error, t) : null}
          onSubmit={(reason) => {
            const done = { onSuccess: () => { toast(t('feat04.done')); setDialog(null); } };
            if (dialog === 'territory') saveTerritory.mutate({ reason }, done);
            else if (dialog === 'import') commitImport.mutate({ reason }, done);
            else rollback.mutate({ batch: dialog, reason }, done);
          }} />
      )}
    </section>
  );
}
