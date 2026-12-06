import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BOUNDS, validCoords } from '@/lib/libya';

/** Reads "32.887, 13.191" (comma, semicolon or spaces) into a pair of numbers, or null when it is not two numbers. */
export function parseCoordinatePair(text: string): [number, number] | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const [a, b] = parts.map(Number) as [number, number];
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
}

/** What is wrong with the pair as typed: both or neither, numbers, inside the world; outside the country is a warning, not an error. */
export function coordinateIssue(lat: string, lon: string): 'pair' | 'number' | 'range' | 'outside' | null {
  const la = lat.trim(), lo = lon.trim();
  if (la === '' && lo === '') return null;
  if (la === '' || lo === '') return 'pair';
  const a = Number(la), b = Number(lo);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 'number';
  if (a < -90 || a > 90 || b < -180 || b > 180) return 'range';
  return validCoords(a, b) ? null : 'outside';
}

/**
 * The coordinates editor of a site: latitude and longitude are checked together (the pair, the numbers, the world range, a warning outside the country bounds of the map),
 * one box takes a pasted pair "lat, lon", and a link opens the point on a map. It adds to the two inputs the form already has (same fields, same save); it never writes by itself.
 */
export function CoordinatesEditor({ lat, lon, onChange, testid }: { lat: string; lon: string; onChange: (lat: string, lon: string) => void; testid: string }) {
  const { t } = useTranslation();
  const [paste, setPaste] = useState('');
  const issue = coordinateIssue(lat, lon);
  const good = issue === null && lat.trim() !== '';
  const href = good || issue === 'outside' ? `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat.trim())}&mlon=${encodeURIComponent(lon.trim())}#map=15/${encodeURIComponent(lat.trim())}/${encodeURIComponent(lon.trim())}` : null;
  const take = (text: string): boolean => {
    const pair = parseCoordinatePair(text);
    if (!pair) return false;
    onChange(String(pair[0]), String(pair[1]));
    setPaste('');
    return true;
  };
  return (
    <div className="flex flex-col gap-1 text-sm sm:col-span-2" data-testid={`${testid}-coords`}>
      <label className="flex flex-col gap-1"><span className="text-mute">{t('coordsEditor.paste')}</span>
        <input className="input max-w-72" inputMode="decimal" placeholder="32.887, 13.191" data-testid={`${testid}-coords-paste`} value={paste} onChange={(e) => setPaste(e.target.value)}
          onPaste={(e) => { if (take(e.clipboardData.getData('text'))) e.preventDefault(); }}
          onBlur={() => { if (paste.trim()) take(paste); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); take(paste); } }} />
      </label>
      {issue && <span role={issue === 'outside' ? 'status' : 'alert'} className={`text-xs ${issue === 'outside' ? 'text-waitInk' : 'text-lateInk'}`} data-testid={`${testid}-coords-issue`} data-issue={issue}>
        {t(`coordsEditor.issue_${issue}`, { latMin: BOUNDS.latMin, latMax: BOUNDS.latMax, lonMin: BOUNDS.lonMin, lonMax: BOUNDS.lonMax })}
      </span>}
      {href && <a className="text-xs text-accent underline" href={href} target="_blank" rel="noopener noreferrer" data-testid={`${testid}-coords-map`}>{t('coordsEditor.open_map')}</a>}
    </div>
  );
}
