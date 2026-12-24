import { diffConfig } from '@/lib/configDiff';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;

/**
 * One settings change from the audit log: the key, who changed it and when, the
 * reason, and the difference between the value before and after, one line per
 * changed field. Shared by Settings > Data > Configuration changes and the
 * settings home 'recent changes' list, which read the same audit rows through
 * different filters; the caller passes its own labels and test id prefix.
 */
export function SettingChangeRow(props: {
  id: number;
  settingKey: string;
  action: string;
  reason: string | null | undefined;
  before: unknown;
  after: unknown;
  byLabel: string;
  reasonLabel: string;
  noValuesLabel?: string;
  testidPrefix: string;
}) {
  const lines = diffConfig(props.before, props.after);
  const p = props.testidPrefix;
  return (
    <li className="rounded-md border border-line p-3 text-sm" data-testid={`${p}-row-${props.id}`}>
      <p className="flex flex-wrap items-center gap-2"><span className="chip bg-card2 font-mono text-xs" dir="ltr">{props.settingKey}</span><span className="text-xs text-mute">{props.action}</span></p>
      <p className="mt-1 text-xs text-mute">{props.byLabel}</p>
      {props.reason && <p className="mt-1" data-testid={props.noValuesLabel ? `${p}-reason-${props.id}` : undefined}>{props.reasonLabel}: {props.reason}</p>}
      {lines.length === 0 ? (props.noValuesLabel ? <p className="mt-2 text-xs text-mute">{props.noValuesLabel}</p> : null) : (
        <ul className="mt-2 space-y-1 font-mono text-xs" dir="ltr" data-testid={props.noValuesLabel ? `${p}-diff-${props.id}` : undefined}>
          {lines.map((l) => (
            <li key={l.path} className={TONE[l.kind]} data-kind={l.kind}>{SIGN[l.kind]} {l.path}: {l.kind === 'changed' ? `${l.from} -> ${l.to}` : l.kind === 'added' ? l.to : l.from}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
