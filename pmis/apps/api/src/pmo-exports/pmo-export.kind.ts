import { Injectable, type OnModuleInit } from '@nestjs/common';
import { EXPORT_KINDS, ExportKindRegistry } from '../exports/kinds';
import { PmoExportsService } from './pmo-exports.service';

/**
 * Engine unification G (10900): the PMO export is a kind/package of the one export door, not its own export
 * service. This provider registers `pmo_site_package` and `pmo_bulk` in the kind registry at module init; the
 * door (`POST /exports {kind: 'pmo_site_package'|'pmo_bulk', format, params}`, `GET /exports`,
 * `GET /exports/{id}/download`) dispatches here, and the package builder keeps every check it had: export grant
 * per part in the site's region, hidden custom fields out, personal columns empty, rate limit, idempotency,
 * disable_export lock on start and download, audit on start/done/download, owner-only 7-day download, and
 * PdfService as the print/PDF/PNG renderer. The legacy `/pmo/exports/*` routes delegate to the same builder.
 */
@Injectable()
export class PmoExportKinds implements OnModuleInit {
  constructor(private readonly registry: ExportKindRegistry, private readonly pkg: PmoExportsService) {}

  onModuleInit(): void {
    const sitePackage = EXPORT_KINDS.find((k) => k.key === 'pmo_site_package')!;
    const bulk = EXPORT_KINDS.find((k) => k.key === 'pmo_bulk')!;
    this.registry.register(sitePackage, {
      start: (auth, params, format, idemKey, _requestId, onStarted) =>
        this.pkg.startSitePackage(auth, { ...params, ...(format ? { format } : {}) }, idemKey, onStarted),
      download: (auth, id) => this.pkg.download(auth, id),
    });
    this.registry.register(bulk, {
      start: (auth, params, format, idemKey, _requestId, onStarted) =>
        this.pkg.startBulk(auth, { ...params, ...(format && format !== 'zip' ? { format } : {}) }, idemKey, onStarted),
      download: (auth, id) => this.pkg.download(auth, id),
    });
  }
}
