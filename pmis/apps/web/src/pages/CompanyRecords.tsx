import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useContractorCompanies } from '@/api/registers';
import { CompanyComplianceChip, CompanyContactsDocuments } from '@/components/CompanyContactsDocuments';
import { EntityRelated } from '@/components/EntityRelated';
import { EntityQrButton, entityLink } from '@/components/EntityQr';
import { CompanyOnboarding } from '@/components/CompanyOnboarding';

/** The contacts, the documents and the onboarding checklist of a company (Companies K3), shared by the company page tab and the stand-alone page. */
export function CompanyRecordsBody({ id }: { id: string }) {
  return (
    <div className="space-y-4" data-testid="company-records-body">
      <CompanyContactsDocuments party={id} canEdit />
      <CompanyOnboarding party={id} canEdit />
      <EntityRelated kind="company" id={id} />
    </div>
  );
}

/** /companies/:id (Companies K3): the contacts, the documents and the onboarding checklist of a company. The company page shows the same content as its "Contacts and documents" tab. */
export function CompanyRecords() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const companies = useContractorCompanies(true);
  const name = companies.data?.find((c) => c.id === id)?.name ?? t('companyDocs.company');
  return (
    <main className="space-y-4 p-4" data-testid="page-company-records">
      <h1 className="flex items-center gap-3 text-xl font-bold">{name}<CompanyComplianceChip party={id} /><EntityQrButton testid="company-qr" labels={[{ url: entityLink('company', { id }), code: name }]} /></h1>
      <CompanyContactsDocuments party={id} canEdit />
      <CompanyOnboarding party={id} canEdit />
      <EntityRelated kind="company" id={id} />
      <h1 className="flex items-center gap-3 text-xl font-bold">{name}<CompanyComplianceChip party={id} /><EntityQrButton testid="company-qr" labels={[{ url: entityLink('company', { id }), code: name }]} /></h1>
      <CompanyRecordsBody id={id} />
    </main>
  );
}
