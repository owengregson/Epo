/**
 * The pure half of the `following-head` probe phase (./list-head.ts): the ONE request it may compose — the production
 * plain-form head of our own following list with one extra `key=value` — and what it records of the answer, without
 * row data or tokens. The parameter comes from the operator (`EPO_PROBE_PARAM`), never from this file.
 */

import type { FetchResult } from '@/adapter/fetch-json';
import { SURFACE } from '@/adapter/ig-surface';

/** One query parameter: lowercase words only, so it can carry neither a second parameter nor a path. */
const PARAM = /^[a-z_]{1,40}=[a-z_]{1,40}$/;
/** The plain form's page-size parameter at the end of its path string: the one place the parameter goes. */
const SPLICE = /(\/following\/\?count=\d+)'/;
/** A row-offset cursor ("50"), as the plain form pages; anything else is opaque. */
const OFFSET = /^\d{1,9}$/;

/** The plain-form head request (no fixed order, no cursor) with `param` spliced in; null if either is refused. */
export function headScript(ownPk: string, param: string): string | null {
  if (!PARAM.test(param)) return null;
  const script = SURFACE.listPageScript(ownPk, 'following', null, true);
  const spliced = script.replace(SPLICE, `$1&${param}'`);
  return spliced === script ? null : spliced;
}

export interface HeadRecord {
  readonly param: string;
  readonly ok: boolean;
  readonly status: number;
  readonly failure: string | null;
  readonly rows: number | null;
  readonly nextMaxId: string | null;
  readonly nextMaxIdIsOffset: boolean;
  /** Whether the page carried a ranking token (the plain order's mark); its value is never recorded. */
  readonly hasRankingToken: boolean;
  readonly keys: readonly string[];
  /** The page's boolean and numeric root values (flags and counts), e.g. `has_more`, `page_size`. */
  readonly flags: Readonly<Record<string, boolean | number>>;
}

/** The answer's shape: status, flags, cursor form and root keys; never a row, a username or a token. */
export function headRecord(param: string, res: FetchResult): HeadRecord {
  const json = res.ok && typeof res.json === 'object' && res.json !== null ? (res.json as Record<string, unknown>) : null;
  const users = Array.isArray(json?.users) ? json.users : null;
  const next = json?.next_max_id;
  const nextMaxId = next === undefined || next === null ? null : String(next);
  const flags = Object.fromEntries(Object.entries(json ?? {})
    .filter((e): e is [string, boolean | number] => typeof e[1] === 'boolean' || typeof e[1] === 'number'));
  return {
    param, ok: res.ok, status: res.status, failure: res.ok ? null : res.kind, rows: users?.length ?? null,
    nextMaxId: nextMaxId !== null && OFFSET.test(nextMaxId) ? nextMaxId : nextMaxId === null ? null : '(opaque)',
    nextMaxIdIsOffset: nextMaxId !== null && OFFSET.test(nextMaxId),
    hasRankingToken: json !== null && 'follow_ranking_token' in json,
    keys: Object.keys(json ?? {}).sort(), flags,
  };
}

/** The page's account ids in list order (written to a separate file outside the repository). */
export function headPks(res: FetchResult): string[] {
  const json = res.ok && typeof res.json === 'object' && res.json !== null ? (res.json as Record<string, unknown>) : null;
  return Array.isArray(json?.users) ? json.users.map((u) => String((u as { pk?: unknown }).pk)) : [];
}
