import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePackArchive, usePackCompare, usePackVersion, usePackVersions, useResendPack, type PackVersion } from '@/api/packVersions';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { formatPackChange, rankPackChanges } from './packDiff';
import { Select } from '@/components/ui/Select';

/**
 * C1-9 (migration 10300): the archive of scheduled PMO packs. Past packs are browsed by scope, kind, date and
 * text search; opening one shows it as it was (its preserved snapshot) and compares any two versions of the same
 * pack, biggest change first with major changes marked. Re-sending goes to the same recipients in the original
 * format, after their grants are checked again; it needs a reason and the schedule owner or a System Admin.
 */
export function PackArchivePage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<PackVersion | null>(null);
  const [versionA, setVersionA] = useState<number | null>(null);
  const [versionB, setVersionB] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const archive = usePackArchive({ search: search || undefined, scope: scope || undefined, kind: kind || undefined, from: from || undefined, to: to || undefined, limit: 50 });
  const versions = usePackVersions(open?.pack_key ?? '');
  const compare = usePackCompare(open?.pack_key ?? '', versionA, versionB);
  const detail = usePackVersion(open?.pack_key ?? '', open?.version_no ?? null);
  const resend = useResendPack();

  const doResend = () => {
    if (!open) return;
    if (reason.trim().length < 3) { setErr(t('reports.pack_resend_reason')); return; }
    setErr(null);
    resend.mutate({ id: open.id, reason: reason.trim() }, { onSuccess: () => toast(t('reports.pack_resent')), onError: (e) => setErr(errText(e, t)) });
  };

  if (!archive.data) return <div data-testid="page-pack-archive"><PageHeader title={t('reports.pack_archive')} /><QueryFallback queries={[archive]} testid="pack-archive-loading" /></div>;
  const items = archive.data.items;

  return (
    <div data-testid="page-pack-archive">
      <PageHeader title={t('reports.pack_archive')} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input data-testid="pack-archive-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('reports.pack_archive_search')} aria-label={t('reports.pack_archive_search')} />
        <Select data-testid="pack-archive-scope" value={scope} onChange={(e) => setScope(e.target.value)} aria-label={t('reports.pack_scope')}>
          <option value="">{t('reports.pack_scope_all')}</option>
          <option value="portfolio">portfolio</option>
          <option value="program">program</option>
          <option value="project">project</option>
        </Select>
        <input data-testid="pack-archive-kind" value={kind} onChange={(e) => setKind(e.target.value)} placeholder={t('reports.pack_kind')} aria-label={t('reports.pack_kind')} />
        <input data-testid="pack-archive-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('reports.pack_from')} />
        <input data-testid="pack-archive-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('reports.pack_to')} />
      </div>
      {items.length === 0 ? <EmptyState title={t('reports.pack_archive_empty')} /> : (
        <Table className="w-full text-sm">
          <THead><Tr><Th>{t('reports.pack')}</Th><Th>{t('reports.pack_version')}</Th><Th>{t('reports.pack_as_of')}</Th><Th>{t('reports.pack_scope')}</Th><Th>{t('reports.pack_kind')}</Th><Th>{t('reports.pack_format')}</Th></Tr></THead>
          <TBody>
            {items.map((item) => (
              <Tr key={item.id}>
                <Td><button type="button" data-testid={`pack-archive-open-${item.id}`} onClick={() => { setOpen(item); setVersionA(null); setVersionB(null); }}>{item.pack_key}</button></Td>
                <Td>{item.version_no}</Td>
                <Td>{item.as_of}</Td>
                <Td>{item.scope}{item.scope_ref ? ` / ${item.scope_ref}` : ''}</Td>
                <Td>{item.kind}</Td>
                <Td>{item.format}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      {open && (
        <section aria-label={t('reports.pack_version_detail')}>
          <h2>{open.pack_key} v{open.version_no} — {open.as_of}</h2>
          {detail.data ? <pre data-testid="pack-archive-snapshot">{JSON.stringify(detail.data.snapshot ?? {}, null, 2)}</pre> : <QueryFallback queries={[detail]} testid="pack-version-loading" />}
          {versions.data && versions.data.versions.length > 1 && (
            <div>
              <label>{t('reports.pack_compare_a')} <Select data-testid="pack-compare-a" value={versionA ?? ''} onChange={(e) => setVersionA(e.target.value ? Number(e.target.value) : null)}><option value="">{t('reports.pack_compare_pick')}</option>{versions.data.versions.map((x) => <option key={x.id} value={x.version_no}>v{x.version_no} — {x.as_of}</option>)}</Select></label>
              <label>{t('reports.pack_compare_b')} <Select data-testid="pack-compare-b" value={versionB ?? ''} onChange={(e) => setVersionB(e.target.value ? Number(e.target.value) : null)}><option value="">{t('reports.pack_compare_pick')}</option>{versions.data.versions.map((x) => <option key={x.id} value={x.version_no}>v{x.version_no} — {x.as_of}</option>)}</Select></label>
            </div>
          )}
          {compare.data && (
            <div>
              <p data-testid="pack-compare-summary">{t('reports.pack_compare_summary', { total: compare.data.summary.total, major: compare.data.summary.major })}</p>
              <ul>{rankPackChanges(compare.data.changes).map((ch) => <li key={ch.path} data-testid={`pack-compare-${ch.path}`}>{formatPackChange(ch)}</li>)}</ul>
            </div>
          )}
          {archive.data.resend_enabled && (
            <div>
              <input data-testid="pack-resend-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reports.pack_resend_reason')} aria-label={t('reports.pack_resend_reason')} />
              <button type="button" data-testid="pack-resend" onClick={doResend} disabled={resend.isPending}>{t('reports.pack_resend')}</button>
            </div>
          )}
          {err && <p role="alert">{err}</p>}
        </section>
      )}
    </div>
  );
}
