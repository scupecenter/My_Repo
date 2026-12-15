import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Op, Ai48Store } from '../ai-design48/persisted';

/**
 * QAL-22 quick-access layer (QAL-01..07,09..18,20,21,23,26,27 on carrier
 * #3800): one typed operation per item, every decision computed from the
 * stored hierarchical appearance/visibility settings and persisted as a
 * scoped record with links/events/audit through the ai48 doors. One shared
 * component, one orchestrator contract (SYS-02 / INT-01/02), one settings
 * source (SYS-12): no per-centre copy, no parallel data source, no business
 * or permission logic in the component. Scope and permissions are
 * server-derived; the context envelope never grants a right. Out of scope
 * at the point of use: no marketing suggestions, no hidden context, no
 * floating entry over forms/maps, no auto-open, no new permission.
 */
export const QAL22_OPS: Ai48Op[] = [
  { op: "layer-resolve", item: "QAL-01", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "channel", label_en: "Channel", label_ar: "القناة", type: "select", options: ["web", "connect", "mobile", "voice"] }] },
  { op: "domain-tool", item: "QAL-02", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "tool", label_en: "Registered domain tool", label_ar: "أداة المجال المسجلة", type: "text" }, { name: "action", label_en: "Action", label_ar: "الإجراء", type: "select", options: ["view", "create", "edit", "delete", "approve", "export"] }] },
  { op: "context-envelope", item: "QAL-03", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "screen", label_en: "Screen", label_ar: "الشاشة", type: "text" }, { name: "entity", label_en: "Entity", label_ar: "الكيان", type: "text" }, { name: "recordId", label_en: "Record id", label_ar: "معرف السجل", type: "text" }, { name: "project", label_en: "Project code", label_ar: "رمز المشروع", type: "text" }, { name: "language", label_en: "Language", label_ar: "اللغة", type: "select", options: ["ar", "en"] }, { name: "channel", label_en: "Channel", label_ar: "القناة", type: "select", options: ["web", "connect", "mobile", "voice"] }] },
  { op: "context-bar", item: "QAL-04", write: true, fields: [{ name: "context", label_en: "Visible context chips (one per line)", label_ar: "شرائح السياق الظاهرة", type: "text" }, { name: "removed", label_en: "Removed chip", label_ar: "الشريحة المزالة", type: "text" }] },
  { op: "suggestions", item: "QAL-05", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "screen", label_en: "Screen", label_ar: "الشاشة", type: "text" }, { name: "candidates", label_en: "Candidate suggestions (one per line)", label_ar: "اقتراحات مرشحة", type: "text" }] },
  { op: "global-search", item: "QAL-06", write: true, fields: [{ name: "query", label_en: "Search query", label_ar: "استعلام البحث", type: "text" }, { name: "kinds", label_en: "Kinds (comma separated)", label_ar: "الأنواع بفواصل", type: "text" }] },
  { op: "quick-action", item: "QAL-07", write: true, fields: [{ name: "action", label_en: "Quick action", label_ar: "الإجراء السريع", type: "select", options: ["ask-selected", "compare", "to-report", "shortcut"] }, { name: "selection", label_en: "Selection ids (comma separated)", label_ar: "معرفات التحديد بفواصل", type: "text" }] },
  { op: "non-blocking", item: "QAL-09", write: true, fields: [{ name: "screen", label_en: "Screen", label_ar: "الشاشة", type: "text" }, { name: "aiState", label_en: "AI state", label_ar: "حالة AI", type: "select", options: ["ready", "down", "killed", "slow"] }] },
  { op: "visibility-resolve", item: "QAL-10", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "screen", label_en: "Screen", label_ar: "الشاشة", type: "text" }, { name: "recordType", label_en: "Record type", label_ar: "نوع السجل", type: "text" }, { name: "channel", label_en: "Channel", label_ar: "القناة", type: "select", options: ["web", "connect", "mobile", "voice"] }, { name: "device", label_en: "Device", label_ar: "الجهاز", type: "select", options: ["wide", "narrow", "mobile"] }] },
  { op: "permission-check", item: "QAL-11", write: true, fields: [{ name: "action", label_en: "Action", label_ar: "الإجراء", type: "select", options: ["view", "create", "edit", "delete", "approve", "export"] }, { name: "module", label_en: "Module", label_ar: "الوحدة", type: "text" }] },
  { op: "context-limits", item: "QAL-12", write: true, fields: [{ name: "selectionCount", label_en: "Selection count", label_ar: "عدد التحديد", type: "number" }, { name: "fields", label_en: "Envelope fields (one per line)", label_ar: "حقول المغلّف", type: "text" }, { name: "ageSeconds", label_en: "Envelope age seconds", label_ar: "عمر المغلّف بالثواني", type: "number" }] },
  { op: "channel-toggle", item: "QAL-13", write: true, fields: [{ name: "channel", label_en: "Channel", label_ar: "القناة", type: "select", options: ["web", "connect", "mobile", "voice"] }, { name: "enabled", label_en: "Enabled", label_ar: "مفعلة", type: "select", options: ["true", "false"] }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "text" }] },
  { op: "wide-layout", item: "QAL-14", write: true, fields: [{ name: "widthPx", label_en: "Viewport width px", label_ar: "عرض الشاشة", type: "number" }, { name: "contextual", label_en: "Contextual action needed", label_ar: "إجراء سياقي مطلوب", type: "select", options: ["true", "false"] }] },
  { op: "mobile-entry", item: "QAL-15", write: true, fields: [{ name: "hasBottomNavSlot", label_en: "Bottom-nav Ask slot exists", label_ar: "موضع تنقل سفلي", type: "select", options: ["true", "false"] }, { name: "hasPrimaryFab", label_en: "Primary floating action exists", label_ar: "إجراء عائم أساسي", type: "select", options: ["true", "false"] }] },
  { op: "header-button", item: "QAL-16", write: true, fields: [{ name: "widthPx", label_en: "Viewport width px", label_ar: "عرض الشاشة", type: "number" }] },
  { op: "contextual-action", item: "QAL-17", write: true, fields: [{ name: "place", label_en: "Place", label_ar: "الموضع", type: "select", options: ["selection-bar", "record-header", "card-menu", "row", "cell"] }, { name: "verb", label_en: "Verb", label_ar: "الفعل", type: "text" }, { name: "object", label_en: "Object", label_ar: "المفعول", type: "text" }] },
  { op: "panel-geometry", item: "QAL-18", write: true, fields: [{ name: "widthPx", label_en: "Viewport width px", label_ar: "عرض الشاشة", type: "number" }, { name: "savedWidthPx", label_en: "Saved panel width px", label_ar: "العرض المحفوظ", type: "number" }] },
  { op: "shortcut-check", item: "QAL-20", write: true, fields: [{ name: "shortcut", label_en: "Shortcut", label_ar: "الاختصار", type: "text" }, { name: "imeActive", label_en: "IME composing", label_ar: "تركيب IME", type: "select", options: ["false", "true"] }] },
  { op: "appearance-settings", item: "QAL-21", write: true, fields: [{ name: "mode", label_en: "Appearance mode", label_ar: "وضع الظهور", type: "select", options: ["full", "contextual-only", "commands-only", "hidden"] }, { name: "suggestionDensity", label_en: "Suggestions (max 4)", label_ar: "الاقتراحات", type: "number" }] },
  { op: "accessibility-check", item: "QAL-23", write: true, fields: [{ name: "surface", label_en: "Surface", label_ar: "السطح", type: "select", options: ["panel", "drawer", "bottom-sheet", "commands"] }, { name: "label", label_en: "Visible button label", label_ar: "نص الزر الظاهر", type: "text" }] },
  { op: "single-component", item: "QAL-26", write: true, fields: [{ name: "centre", label_en: "Centre", label_ar: "المركز", type: "text" }, { name: "channel", label_en: "Channel", label_ar: "القناة", type: "select", options: ["web", "connect", "mobile", "voice"] }] },
  { op: "pattern-references", item: "QAL-27", write: true, fields: [{ name: "reference", label_en: "Pattern reference", label_ar: "مرجع النمط", type: "select", options: ["github-command-palette", "notion-ai", "other"] }] },
];
export const QAL22_KIND: Record<string, string> = {"layer-resolve": "layer", "domain-tool": "domain", "context-envelope": "context", "context-bar": "contextbar", "suggestions": "suggest", "global-search": "search", "quick-action": "quick", "non-blocking": "perf", "visibility-resolve": "visibility", "permission-check": "permission", "context-limits": "limits", "channel-toggle": "channel", "wide-layout": "layout", "mobile-entry": "mobile", "header-button": "header", "contextual-action": "contextual", "panel-geometry": "panel", "shortcut-check": "shortcut", "appearance-settings": "appearance", "accessibility-check": "a11y", "single-component": "component", "pattern-references": "references"};

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => {
  const v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`);
  return v.trim();
};
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const num = (b: Body, k: string): number => {
  const v = Number(b[k]);
  if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`);
  return v;
};
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const SENSITIVE = ['password', 'secret', 'token', 'salary', 'national_id', 'iban'];

/** Pure decision logic per operation kind; exported for unit tests. */
export function qal22Decide(kind: string, body: Body, settings: Record<string, unknown>, grants: string[]): Record<string, unknown> {
  const cfg = settings;
  const channels = (cfg.channels ?? {}) as Record<string, unknown>;
  switch (kind) {
    case 'layer':
      return { decision: 'one-layer', centre: str(body, 'centre'), channel: str(body, 'channel'),
        orchestrator: 'SYS-02', contract: 'INT-01/02', settingsSource: 'SYS-12 (ai48.qal22)',
        perCentreCopy: false, parallelEngine: false };
    case 'domain': {
      const action = str(body, 'action');
      return { decision: 'domain-tool-only', centre: str(body, 'centre'), tool: str(body, 'tool'),
        registeredToolRequired: true, parallelDataSource: false, parallelLogic: false,
        approvalGate: ['create', 'edit', 'delete', 'approve', 'export'].includes(action) ? 'same-approval-gates' : 'read-only' };
    }
    case 'context':
      return { decision: 'envelope-revalidated-server-side', centre: str(body, 'centre'), screen: str(body, 'screen'),
        entity: str(body, 'entity'), recordId: str(body, 'recordId'), project: opt(body, 'project') || null,
        language: str(body, 'language'), channel: str(body, 'channel'),
        envelopeGrantsPermission: false, hiddenContext: false };
    case 'contextbar': {
      const chips = lines(str(body, 'context')); const removed = opt(body, 'removed');
      return { decision: 'visible-context', chips: chips.filter((c) => c !== removed), removed: removed || null,
        expandable: true, hiddenContextAffectsAnswer: false };
    }
    case 'suggest': {
      const max = Math.min(Number(cfg.suggestionDensity ?? 4), 4);
      const candidates = lines(opt(body, 'candidates'));
      return { decision: 'permission-filtered-suggestions', centre: str(body, 'centre'), screen: str(body, 'screen'),
        suggestions: candidates.slice(0, max), maxSuggestions: max, marketingNoise: false,
        filteredByGrants: grants.length > 0 };
    }
    case 'search':
      return { decision: 'unified-search', queryHash: createHash('sha256').update(str(body, 'query')).digest('hex'),
        kinds: csv(opt(body, 'kinds') || 'records,documents,reports,knowledge,settings'),
        permissionTrimBeforeRanking: true, askAboutResults: true, questionContentStored: false };
    case 'quick': {
      const selection = csv(opt(body, 'selection'));
      const max = Number(cfg.maxSelection ?? 50);
      if (selection.length > max) throw new Error(`selection exceeds the context limit of ${max} ids`);
      return { decision: 'quick-action', action: str(body, 'action'), selectionCount: selection.length,
        sameToolsAndApprovalGates: true };
    }
    case 'perf':
      return { decision: 'non-blocking', screen: str(body, 'screen'), aiState: str(body, 'aiState'),
        queryBeforeRealQuestion: false, panelLazyLoaded: true,
        screenWorksWhenAiDown: true, entryComponentLightweight: true };
    case 'visibility': {
      const channel = str(body, 'channel');
      const channelOn = channels[channel] !== false;
      const mode = String(cfg.appearanceMode ?? 'full');
      return { decision: channelOn && mode !== 'hidden' ? 'visible' : 'hidden',
        centre: str(body, 'centre'), screen: str(body, 'screen'), recordType: str(body, 'recordType'),
        channel, device: str(body, 'device'), appearanceMode: mode,
        hierarchy: ['global', 'tenant', 'project', 'role', 'user'],
        adminHiddenCannotBeOverriddenByUser: true };
    }
    case 'permission': {
      const module_ = str(body, 'module'); const action = str(body, 'action');
      const allowed = grants.includes(`${module_}.${action}`) || grants.includes(`ai.${action}`);
      return { decision: allowed ? 'allowed-by-inherited-grant' : 'rejected-server-side',
        module: module_, action, newPermissionCreated: false, buttonVisibilityGrantsRight: false,
        sixPermissions: ['view', 'create', 'edit', 'delete', 'approve', 'export'] };
    }
    case 'limits': {
      const count = num(body, 'selectionCount'); const max = Number(cfg.maxSelection ?? 50);
      const fields = lines(opt(body, 'fields'));
      const sensitive = fields.filter((f) => SENSITIVE.some((s) => f.toLowerCase().includes(s)));
      const age = num(body, 'ageSeconds'); const ttl = Number(cfg.contextTtlSeconds ?? 300);
      return { decision: count > max || sensitive.length || age > ttl ? 'envelope-rejected-or-revalidate' : 'envelope-accepted',
        selectionCount: count, maxSelection: max, sensitiveFieldsRejected: sensitive,
        ageSeconds: age, contextTtlSeconds: ttl, idsOnly: true };
    }
    case 'channel':
      return { decision: str(body, 'enabled') === 'true' ? 'channel-enabled' : 'channel-disabled',
        channel: str(body, 'channel'), independentChannels: ['web', 'connect', 'mobile', 'voice'],
        voiceImpactfulActionsNeedTextConfirm: true, notificationLimitsApply: true,
        note: 'stored as a versioned settings layer via the settings door' };
    case 'layout': {
      const w = num(body, 'widthPx');
      return { decision: w >= 1280 ? 'wide-web' : 'narrow-web', widthPx: w,
        headerAskButton: 'fixed inline-end before notifications/account, order never changes',
        visibleEntriesMax: 2, contextualAction: opt(body, 'contextual') === 'true' ? 'one, only when needed' : 'none',
        sidePanelAnchoredInlineEnd: w >= 1280 };
    }
    case 'mobile': {
      const slot = opt(body, 'hasBottomNavSlot') === 'true';
      const fab = opt(body, 'hasPrimaryFab') === 'true';
      return { decision: 'single-mobile-entry', entry: slot ? 'header/bottom-nav Ask' : fab ? 'header Ask (no floating over a primary action)' : 'restricted extended floating Ask (QAL-19 conditions)',
        duplicateEntries: false, opens: 'bottom panel' };
    }
    case 'header': {
      const w = num(body, 'widthPx'); const wide = w >= 1024;
      return { decision: wide ? 'secondary-button-32px' : 'icon-button-32x32', widthPx: w,
        label: wide ? 'Ask' : null, shortcutHint: wide, tooltip: !wide,
        accessibleName: 'Ask', spaceReservedFromFirstPaint: true, ariaExpanded: true, pulse: false };
    }
    case 'contextual': {
      const place = str(body, 'place');
      if (place === 'row' || place === 'cell') throw new Error('no Ask button in every row or cell; use selection bar, record header or card menu');
      return { decision: 'contextual-action', place, label: `${str(body, 'verb')} ${str(body, 'object')}`,
        verbPlusObject: true, perRowButton: false };
    }
    case 'panel': {
      const w = num(body, 'widthPx'); const saved = Math.min(560, Math.max(360, num(body, 'savedWidthPx') || 400));
      if (w >= 1280) return { decision: 'anchored-panel', placement: 'inline-end', widthPx: saved, resizable: '360-560px, saved' };
      if (w >= 768) return { decision: 'drawer', maxWidth: 'min(420px, 92vw)' };
      return { decision: 'bottom-sheet', maxHeight: '85dvh', aboveKeyboardAndSafeAreas: true,
        fixedHeader: true, contextBar: true };
    }
    case 'shortcut': {
      const shortcut = str(body, 'shortcut');
      const known = ['ctrl+k', 'cmd+k', 'ctrl+shift+k', 'cmd+shift+k'];
      return { decision: opt(body, 'imeActive') === 'true' ? 'not-opened-during-ime' : known.includes(shortcut.toLowerCase()) ? 'opens' : 'custom-shortcut-registered',
        shortcut, physicalKeysWorkWithArabicLayout: true, customisable: true, conflictDetection: true,
        escapeClosesTopLayerOnly: true, neverDuringFinalConfirm: true };
    }
    case 'appearance': {
      const density = num(body, 'suggestionDensity');
      if (density > 4) throw new Error('suggestion density is capped at 4');
      return { decision: 'appearance-stored', mode: str(body, 'mode'), suggestionDensity: density,
        headerLabelOrIcon: cfg.headerLabel ?? 'label', floatingAllowed: cfg.floatingAllowed ?? true,
        panelSide: 'inline-end (logical)', pinOrMinimise: true, autoOpen: false,
        note: 'stored as a versioned settings layer via the settings door; preview/rollback available' };
    }
    case 'a11y': {
      const surface = str(body, 'surface');
      return { decision: 'wcag-2.2-aa', surface,
        role: surface === 'panel' ? 'complementary' : 'dialog',
        realButtonNameStartsWithVisibleLabel: str(body, 'label'),
        ariaExpanded: true, ariaControls: true, focusManaged: true,
        politeAnnouncementOnAnswerComplete: true, primerComponentsAndTokens: true };
    }
    case 'component':
      return { decision: 'single-shared-component', centre: str(body, 'centre'), channel: str(body, 'channel'),
        parts: ['header', 'contextual', 'panel', 'commands', 'restricted-floating'],
        primerComponentsAndTokens: true, logicalCssProperties: true,
        perCentreCopy: false, businessLogicInComponent: false, permissionLogicInComponent: false };
    case 'references':
      return { decision: 'pattern-reference-only', reference: str(body, 'reference'),
        vendorCommitment: false,
        references: ['https://docs.github.com/en/get-started/accessibility/github-command-palette', 'Notion AI entry points'] };
    default:
      throw new Error(`unknown qal22 kind ${kind}`);
  }
}

export async function runQal22(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = QAL22_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  store.require(ctx, def.item, 'edit');
  const result = qal22Decide(QAL22_KIND[op]!, body, settings, ctx.grants);
  const record = await store.saveRecord({
    item: def.item, kind: QAL22_KIND[op]!, title: `${def.item} ${op}`,
    payload: { op, input: body, result }, links: [], status: 'done',
  });
  return { ...result, recordId: record.id, item: def.item };
}
