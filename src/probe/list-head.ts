/**
 * READ-ONLY, at most ONE request: `EPO_PROBE=following-head EPO_PROBE_PARAM=<key=value>`. Reads the page-local
 * sentinel and the own id from the session cookie (no request), then asks the head of our own following list in
 * the plain form with that one parameter — once, no retry, no second page, no health visit. Built to learn whether
 * a sort order can serve as a newest-first head (2026-11-13 handoff, item 4). Saves `list-head-<param>.json` (the
 * answer's shape) and `list-head-<param>-pks.json` (ids in list order: real account data, outside the repository).
 */

import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fetchJson } from '@/adapter/fetch-json';
import { Sentinel } from '@/adapter/sentinel';
import type { InstagramTab } from '@/adapter/tab';
import { electronIgSession } from '@/main/services/ig-session';
import { headPks, headRecord, headScript } from '@/probe/list-head-shape';
import * as logger from '@/utils/logger';

export async function followingHeadProbe(tab: InstagramTab, out: string): Promise<void> {
  const param = process.env.EPO_PROBE_PARAM?.trim() ?? '';
  const name = `list-head-${param.replace(/[^a-z_=]/g, '') || 'none'}`;
  const save = (file: string, value: unknown): void =>
    writeFileSync(path.join(out, `${file}.json`), JSON.stringify(value, null, '  '), 'utf8');
  const sentinel = await new Sentinel(tab).check();
  const ownPk = await electronIgSession().readCookie('ds_user_id');
  const script = ownPk === null ? null : headScript(ownPk, param);
  if (sentinel !== 'ok' || script === null) {
    // Nothing is asked: a wall, no session, or a parameter the phase refuses.
    save(name, { asked: false, sentinel, session: ownPk !== null, param, refusedParam: ownPk !== null && script === null });
    logger.warn('probe: following-head asked nothing', { sentinel, session: ownPk !== null, param });
    return;
  }
  const res = await fetchJson(tab, script);
  const record = headRecord(param, res);
  save(name, { asked: true, sentinel, ...record });
  save(`${name}-pks`, headPks(res));
  logger.info('probe: following-head', { ...record, keys: record.keys.length });
}
