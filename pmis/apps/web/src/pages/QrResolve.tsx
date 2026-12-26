import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { resolveQrLabel } from '@/api/qrLabels';

/**
 * /qr/<token> (999685): the address a printed label opens. The token grants nothing: this
 * page is inside the signed-in shell, resolve re-checks the project and the module right
 * in the database, and only then does it go to the record. A denied, revoked or unknown
 * token shows one plain refusal and no name. When the setting allows the offline scan
 * cache, the last allowed code/name (never the token) is kept on this device.
 */
export function QrResolve() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const [target, setTarget] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let live = true;
    const project = params.get('project_id');
    const source = window.matchMedia('(pointer: coarse)').matches ? 'mobile' : 'web';
    resolveQrLabel(token, project, source)
      .then((r) => {
        if (!live) return;
        if (r.allow_offline_scan_cache) {
          try {
            localStorage.setItem('qr.lastScan', JSON.stringify({ code: r.code, name: r.name, at: new Date().toISOString() }));
          } catch { /* cache is optional */ }
        }
        setTarget(r.target_path);
      })
      .catch(() => { if (live) setDenied(true); });
    return () => { live = false; };
  }, [token, params]);

  if (target) return <Navigate to={target} replace />;
  return (
    <div className="card mx-auto mt-10 w-[min(480px,94vw)] space-y-2 p-5" data-testid="qr-resolve">
      <h1 className="text-lg font-bold">{t('qr.resolve_title')}</h1>
      <p className="text-sm text-mute" role={denied ? 'alert' : undefined}>
        {denied ? t('qr.denied') : t('qr.resolving')}
      </p>
    </div>
  );
}
