/**
 * Shareable links: the parameters that differ from the defaults, as JSON in the URL hash
 * (#p=…). Numbers keep every bit (JSON prints doubles exactly), the deep-zoom centre travels
 * as its decimal strings; restoreParams validates whatever comes back.
 */
import { createDefaultParams, type Params } from './params';

const PREFIX = '#p=';

/** Hash for `p` ('' when everything is at its default). */
export function hashFromParams(p: Params): string {
  const def = createDefaultParams() as unknown as Record<string, unknown>;
  const diff: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (JSON.stringify(v) !== JSON.stringify(def[k])) diff[k] = v;
  }
  return Object.keys(diff).length ? PREFIX + encodeURIComponent(JSON.stringify(diff)) : '';
}

/** Parameters in a hash made by hashFromParams; null when it holds none. */
export function paramsFromHash(hash: string): Partial<Params> | null {
  if (!hash.startsWith(PREFIX)) return null;
  try {
    const v: unknown = JSON.parse(decodeURIComponent(hash.slice(PREFIX.length)));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<Params>) : null;
  } catch {
    return null;
  }
}
