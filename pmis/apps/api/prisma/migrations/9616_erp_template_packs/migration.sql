-- 9616 ERP linkage: the certified per-ERP template packs (item 41, owner decision 2026-12-09 13:48).
-- Additive seed rows of the existing integration_edi_templates table (9578): no new table, no grant, no door,
-- no contract change. Every row is DATA: direction, format, parse/generate spec, field and value maps, event
-- selections and channel settings of one ERP shape. Applying a pack copies the row onto the link; the shipped
-- row is never edited in place. Every INSERT is idempotent (WHERE NOT EXISTS on the code). Packs start
-- enabled; a link uses none until an admin applies one.
--
-- Coverage: SAP S/4HANA (OData connector, IDoc XML, EDIFACT), Oracle Fusion (REST connector, FBDI CSV),
-- Microsoft Dynamics 365 F&O, Odoo, NetSuite, Sage X3, Infor CloudSuite (ION BOD), Workday, Epicor Kinetic,
-- IFS Cloud, Zoho Books, QuickBooks Online, Tally Prime, plus neutral UN/EDIFACT and fixed-width flat-file
-- format templates. The generic_rest_json template of 9578 stays the default every new link starts from.
--
-- spec keys used by the packs:
--   kind             'connector' (umbrella preset) or 'format' (parse/generate definition)
--   pack             pack code the row belongs to
--   channel_settings channel, base path, auth style, paging, default schedule of the link
--   event_selections business events the link subscribes to or polls
--   field_maps       per register: external field -> register field
--   value_maps       currency (ISO 4217), unit-of-measure and plain value translations
--   parse / generate for format templates: root element, segments, field positions

-- ---------------------------------------------------------------- SAP S/4HANA: the OData connector.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'sap_s4hana', 'SAP S/4HANA (OData connector)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'sap_s4hana',
  'channel_settings', jsonb_build_object('channel', 'rest', 'adapter', 'sap_odata', 'base_path', '/sap/opu/odata/sap/API_PRODUCT_SRV', 'entity_set', 'A_Product', 'odata_version', 'v2', 'auth', 'basic_or_oauth2_bearer', 'csrf_token_fetch', true, 'etag_if_match', true, 'paging', 'top_skip', 'delta_filter', 'LastChangeDateTime', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('business_partner_changed', 'product_changed', 'sales_order_created', 'purchase_order_changed', 'goods_receipt_posted', 'invoice_posted'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('BusinessPartner', 'code', 'BusinessPartnerFullName', 'name', 'TaxNumber', 'tax_id', 'Address', 'address'),
    'items', jsonb_build_object('Product', 'code', 'ProductDescription', 'name', 'BaseUnit', 'uom'),
    'orders', jsonb_build_object('SalesOrder', 'doc_no', 'CreationDate', 'doc_date', 'SoldToParty', 'customer', 'TotalNetAmount', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'iso_unece', 'fallback', 'EA')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'sap_s4hana');

-- SAP IDoc over XML: parse and generate.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'sap_idoc_xml', 'SAP IDoc (XML)', 'both', 'xml', jsonb_build_object(
  'kind', 'format', 'pack', 'sap_s4hana',
  'parse', jsonb_build_object('root', 'IDOC', 'control_segment', 'EDI_DC40', 'data_segment_prefix', 'E1', 'id_field', 'DOCNUM', 'message_type_field', 'MESTYP'),
  'generate', jsonb_build_object('root', 'IDOC', 'control_segment', 'EDI_DC40', 'begin_attribute', 'BEGIN', 'segment_attribute', 'SEGMENT'),
  'message_types', jsonb_build_array('DEBMAS', 'MATMAS', 'ORDERS05', 'INVOIC02', 'DESADV'),
  'field_maps', jsonb_build_object('partners', jsonb_build_object('E1KNA1M/KUNNR', 'code', 'E1KNA1M/NAME1', 'name'), 'items', jsonb_build_object('E1MARAM/MATNR', 'code', 'E1MAKTM/MAKTX', 'name')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'sap_idoc_xml');

-- SAP EDIFACT flavour (subset of the neutral EDIFACT template, SAP segment order).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'sap_edifact', 'SAP EDIFACT (orders/invoices/despatch)', 'both', 'edifact', jsonb_build_object(
  'kind', 'format', 'pack', 'sap_s4hana',
  'messages', jsonb_build_array('ORDERS', 'ORDRSP', 'DESADV', 'INVOIC'),
  'envelope', jsonb_build_array('UNB', 'UNH', 'UNT', 'UNZ'),
  'parse', jsonb_build_object('segment_terminator', '''', 'element_separator', '+', 'component_separator', ':', 'release_character', '?'),
  'field_maps', jsonb_build_object('orders', jsonb_build_object('BGM/1004', 'doc_no', 'DTM/137', 'doc_date', 'NAD/BY', 'customer', 'LIN/7140', 'item_code', 'QTY/6060', 'qty')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'sap_edifact');

-- ---------------------------------------------------------------- Oracle Fusion Cloud: REST connector and FBDI.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'oracle_fusion', 'Oracle Fusion Cloud (REST connector)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'oracle_fusion',
  'channel_settings', jsonb_build_object('channel', 'rest', 'adapter', 'oracle_fusion_rest', 'base_path', '/fscmRestApi/resources/11.13.18.05/', 'resource', 'itemsV2', 'auth', 'basic_or_oauth2', 'finder', 'q', 'paging', 'offset_limit', 'delta_filter', 'LastUpdateDate', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('supplier_changed', 'item_changed', 'purchase_order_changed', 'receipt_created', 'payables_invoice_created'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('Supplier', 'name', 'SupplierNumber', 'code', 'TaxpayerId', 'tax_id'),
    'items', jsonb_build_object('ItemNumber', 'code', 'ItemDescription', 'name', 'PrimaryUOMValue', 'uom'),
    'orders', jsonb_build_object('OrderNumber', 'doc_no', 'Ordered', 'total', 'Supplier', 'supplier')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'oracle_fusion');

INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'oracle_fbdi_csv', 'Oracle FBDI (file-based data import, CSV)', 'in', 'csv', jsonb_build_object(
  'kind', 'format', 'pack', 'oracle_fusion',
  'parse', jsonb_build_object('package', 'zip', 'header_row', true, 'delimiter', ',', 'charset', 'utf-8', 'one_file_per_interface_table', true),
  'interface_tables', jsonb_build_array('POZ_SUPPLIERS_INT', 'EGP_SYSTEM_ITEMS_INTERFACE', 'PO_HEADERS_INTERFACE'),
  'field_maps', jsonb_build_object('partners', jsonb_build_object('VENDOR_NAME', 'name', 'VENDOR_NUMBER', 'code', 'TAXPAYER_ID', 'tax_id')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'oracle_fbdi_csv');

-- ---------------------------------------------------------------- Microsoft Dynamics 365 Finance & Operations.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'dynamics365_fno', 'Microsoft Dynamics 365 Finance & Operations (OData)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'dynamics365_fno',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/data/', 'auth', 'entra_oauth2_client_credentials', 'paging', 'odata_nextlink', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('vendor_changed', 'product_changed', 'purchase_order_changed', 'sales_order_changed', 'invoice_posted'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('VendorAccountNumber', 'code', 'VendorOrganizationName', 'name', 'TaxExemptNumber', 'tax_id'),
    'items', jsonb_build_object('ItemNumber', 'code', 'ProductName', 'name', 'UnitSymbol', 'uom'),
    'orders', jsonb_build_object('PurchaseOrderNumber', 'doc_no', 'OrderVendorAccountNumber', 'supplier', 'TotalAmount', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'dynamics365_fno');

-- ---------------------------------------------------------------- Odoo (XML-RPC / JSON-2 external API).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'odoo', 'Odoo (external API)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'odoo',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/json/2/', 'auth', 'api_key_bearer', 'paging', 'offset_limit', 'default_schedule', '*/15 * * * *', 'external_ids', 'ir.model.data xmlid'),
  'event_selections', jsonb_build_array('partner_changed', 'product_changed', 'sale_order_changed', 'purchase_order_changed', 'invoice_posted'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('res.partner/ref', 'code', 'res.partner/name', 'name', 'res.partner/vat', 'tax_id'),
    'items', jsonb_build_object('product.template/default_code', 'code', 'product.template/name', 'name', 'product.template/uom_id', 'uom'),
    'orders', jsonb_build_object('sale.order/name', 'doc_no', 'sale.order/partner_id', 'customer', 'sale.order/amount_total', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'odoo_uom_reference')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'odoo');

-- ---------------------------------------------------------------- Oracle NetSuite (SuiteTalk REST).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'netsuite', 'Oracle NetSuite (SuiteTalk REST)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'netsuite',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/services/rest/record/v1/', 'auth', 'tba_oauth1_or_oauth2', 'paging', 'offset_limit', 'default_schedule', '*/15 * * * *', 'delta_source', 'saved_search'),
  'event_selections', jsonb_build_array('vendor_changed', 'item_changed', 'purchase_order_changed', 'sales_order_changed', 'invoice_posted'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('entityid', 'code', 'companyName', 'name', 'vatRegNumber', 'tax_id'),
    'items', jsonb_build_object('itemId', 'code', 'displayName', 'name', 'baseUnit', 'uom'),
    'orders', jsonb_build_object('tranId', 'doc_no', 'entity', 'customer', 'total', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'netsuite');

-- ---------------------------------------------------------------- Sage X3.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'sage_x3', 'Sage X3 (REST)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'sage_x3',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/api1/', 'auth', 'oauth2', 'paging', 'odata_nextlink', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('business_partner_changed', 'product_changed', 'purchase_order_changed', 'sales_order_changed'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('BPRNUM', 'code', 'BPRNAM', 'name', 'VACBPR', 'tax_id'),
    'items', jsonb_build_object('ITMREF', 'code', 'ITMDES', 'name', 'STU', 'uom'),
    'orders', jsonb_build_object('POHNUM', 'doc_no', 'BPSNUM', 'supplier', 'TOTNET', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'sage_x3');

-- ---------------------------------------------------------------- Infor CloudSuite (ION BOD over XML).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'infor_ion_bod', 'Infor CloudSuite (ION BOD, XML)', 'both', 'xml', jsonb_build_object(
  'kind', 'format', 'pack', 'infor_cloudsuite',
  'parse', jsonb_build_object('root', 'BOD', 'verb_element', 'ApplicationArea/Verb', 'noun_element', 'ApplicationArea/Noun', 'id_field', 'BODID'),
  'generate', jsonb_build_object('root', 'BOD', 'sender_element', 'ApplicationArea/Sender/LogicalID'),
  'nouns', jsonb_build_array('SyncSupplierPartyMaster', 'SyncItemMaster', 'SyncPurchaseOrder', 'SyncSalesOrder', 'SyncInvoice'),
  'field_maps', jsonb_build_object('partners', jsonb_build_object('SupplierPartyMaster/PartyIDs/ID', 'code', 'SupplierPartyMaster/Name', 'name'), 'items', jsonb_build_object('ItemMaster/ItemID/ID', 'code', 'ItemMaster/Description', 'name')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'infor_ion_bod');

-- ---------------------------------------------------------------- Workday (mostly inbound to us: workers, suppliers).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'workday', 'Workday (REST / RaaS)', 'in', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'workday',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/api/', 'auth', 'oauth2_refresh_token', 'paging', 'offset_limit', 'default_schedule', '0 * * * *', 'bulk_source', 'raas_report_json'),
  'event_selections', jsonb_build_array('worker_changed', 'supplier_changed', 'cost_center_changed'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('Supplier_ID', 'code', 'Supplier_Name', 'name', 'Tax_ID', 'tax_id'),
    'employees', jsonb_build_object('Worker_ID', 'code', 'Full_Name', 'name', 'Primary_Work_Email', 'email')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'workday');

-- ---------------------------------------------------------------- Epicor Kinetic.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'epicor_kinetic', 'Epicor Kinetic (REST/OData)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'epicor_kinetic',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/api/v2/odata/', 'auth', 'api_key_plus_basic', 'paging', 'odata_nextlink', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('vendor_changed', 'part_changed', 'purchase_order_changed', 'sales_order_changed'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('VendorNum', 'code', 'Name', 'name', 'TaxID', 'tax_id'),
    'items', jsonb_build_object('PartNum', 'code', 'PartDescription', 'name', 'IUM', 'uom'),
    'orders', jsonb_build_object('PONum', 'doc_no', 'VendorNum', 'supplier', 'TotalOrder', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'epicor_kinetic');

-- ---------------------------------------------------------------- IFS Cloud.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'ifs_cloud', 'IFS Cloud (OData)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'ifs_cloud',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/main/ifsapplications/projection/', 'auth', 'oauth2_client_credentials', 'paging', 'odata_nextlink', 'default_schedule', '*/15 * * * *'),
  'event_selections', jsonb_build_array('supplier_changed', 'part_changed', 'purchase_order_changed', 'customer_order_changed'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('SupplierId', 'code', 'Name', 'name', 'TaxIdNumber', 'tax_id'),
    'items', jsonb_build_object('PartNo', 'code', 'Description', 'name', 'UnitMeas', 'uom'),
    'orders', jsonb_build_object('OrderNo', 'doc_no', 'SupplierId', 'supplier', 'TotalAmount', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'ifs_cloud');

-- ---------------------------------------------------------------- Zoho Books / Zoho Inventory.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'zoho_books', 'Zoho Books (REST v3)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'zoho_books',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/books/v3/', 'auth', 'oauth2_refresh_token', 'paging', 'page_per_page', 'default_schedule', '*/30 * * * *'),
  'event_selections', jsonb_build_array('contact_changed', 'item_changed', 'sales_order_changed', 'purchase_order_changed', 'invoice_created'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('contact_id', 'external_id', 'contact_name', 'name', 'gst_no', 'tax_id'),
    'items', jsonb_build_object('sku', 'code', 'name', 'name', 'unit', 'uom'),
    'orders', jsonb_build_object('salesorder_number', 'doc_no', 'customer_id', 'customer', 'total', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'zoho_books');

-- ---------------------------------------------------------------- QuickBooks Online.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'quickbooks_online', 'QuickBooks Online (REST v3 + CDC)', 'both', 'json', jsonb_build_object(
  'kind', 'connector', 'pack', 'quickbooks_online',
  'channel_settings', jsonb_build_object('channel', 'rest', 'base_path', '/v3/company/', 'auth', 'oauth2_refresh_token', 'paging', 'query_startposition', 'default_schedule', '*/30 * * * *', 'delta_source', 'cdc'),
  'event_selections', jsonb_build_array('vendor_changed', 'item_changed', 'purchase_order_changed', 'invoice_changed'),
  'field_maps', jsonb_build_object(
    'partners', jsonb_build_object('DisplayName', 'name', 'AcctNum', 'code', 'TaxIdentifier', 'tax_id'),
    'items', jsonb_build_object('Sku', 'code', 'Name', 'name', 'UnitOfMeasure', 'uom'),
    'orders', jsonb_build_object('DocNumber', 'doc_no', 'VendorRef', 'supplier', 'TotalAmt', 'total')),
  'value_maps', jsonb_build_object('currency', jsonb_build_object('mode', 'iso_4217'), 'uom', jsonb_build_object('mode', 'per_link_table')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'quickbooks_online');

-- ---------------------------------------------------------------- Tally Prime (TDL XML, inbound master/voucher import).
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'tally_prime', 'Tally Prime (TDL XML)', 'in', 'xml', jsonb_build_object(
  'kind', 'format', 'pack', 'tally_prime',
  'parse', jsonb_build_object('root', 'ENVELOPE', 'collection_element', 'COLLECTION', 'id_field', 'GUID', 'voucher_element', 'VOUCHER'),
  'collections', jsonb_build_array('Ledger', 'StockItem', 'Voucher'),
  'field_maps', jsonb_build_object('partners', jsonb_build_object('LEDGER/NAME', 'name', 'LEDGER/PARENT', 'group', 'LEDGER/LEDGERGSTIN', 'tax_id'), 'items', jsonb_build_object('STOCKITEM/NAME', 'name', 'STOCKITEM/BASEUNITS', 'uom')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'tally_prime');

-- ---------------------------------------------------------------- Neutral formats: UN/EDIFACT and fixed-width flat file.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'generic_edifact', 'Generic UN/EDIFACT (orders/invoices/despatch)', 'both', 'edifact', jsonb_build_object(
  'kind', 'format', 'pack', 'generic',
  'messages', jsonb_build_array('ORDERS', 'ORDRSP', 'DESADV', 'INVOIC', 'PRICAT'),
  'envelope', jsonb_build_array('UNB', 'UNH', 'UNT', 'UNZ'),
  'parse', jsonb_build_object('segment_terminator', '''', 'element_separator', '+', 'component_separator', ':', 'release_character', '?'),
  'field_maps', jsonb_build_object('orders', jsonb_build_object('BGM/1004', 'doc_no', 'DTM/137', 'doc_date', 'NAD/BY', 'customer', 'NAD/SU', 'supplier', 'LIN/7140', 'item_code', 'QTY/6060', 'qty', 'MOA/5025', 'total')))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'generic_edifact');

INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'generic_flat_fixed', 'Generic fixed-width flat file', 'in', 'fixed', jsonb_build_object(
  'kind', 'format', 'pack', 'generic',
  'parse', jsonb_build_object('record_length', 'per_layout', 'charset', 'utf-8', 'line_ending', 'crlf',
    'fields', jsonb_build_array(
      jsonb_build_object('name', 'record_type', 'start', 1, 'length', 2),
      jsonb_build_object('name', 'code', 'start', 3, 'length', 20),
      jsonb_build_object('name', 'name', 'start', 23, 'length', 60),
      jsonb_build_object('name', 'qty', 'start', 83, 'length', 12),
      jsonb_build_object('name', 'uom', 'start', 95, 'length', 6))),
  'generate', jsonb_build_object('pad', 'space', 'align_numbers', 'right'))
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'generic_flat_fixed');

-- Company identity per certified provider pack: a link applied from one of these packs must
-- carry the provider's own company field, and an inbound record whose company value does not
-- match the link's configured company is refused before anything is applied (preview shows
-- the mismatch, apply writes nothing for that record). Idempotent merge into the seed spec,
-- so replaying this migration never duplicates a pack and never drops an admin's other keys.
UPDATE public.integration_edi_templates t
SET spec = t.spec || jsonb_build_object(
  'company_identity', jsonb_build_object(
    'required', true,
    'field', CASE t.code
      WHEN 'sap_s4hana' THEN 'CompanyCode'
      WHEN 'oracle_fusion' THEN 'BusinessUnitId'
      WHEN 'dynamics365_fno' THEN 'dataAreaId'
      WHEN 'odoo' THEN 'company_id'
    END,
    'mismatch', 'refuse_before_apply',
    'preview', 'classify_new_duplicate_conflict_without_writing',
    'apply', 'once_per_external_id'))
WHERE t.code IN ('sap_s4hana', 'oracle_fusion', 'dynamics365_fno', 'odoo');
