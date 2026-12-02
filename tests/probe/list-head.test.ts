/**
 * The `following-head` probe phase composes ONE request and records its shape without row data (2026-12-01): the
 * production plain-form head with the operator's one key=value, never a cursor, never the fixed order.
 */
import type { FetchResult } from '@/adapter/fetch-json';
import { headPks, headRecord, headScript } from '@/probe/list-head-shape';

const ok = (json: unknown): FetchResult =>
  ({ ok: true, status: 200, json, decoded: { ok: true, json, format: 'json', payloads: 1, final: null } }) as FetchResult;

describe('headScript', () => {
  test('the plain-form head with the one parameter: no cursor, no fixed order', () => {
    const script = headScript('42', 'order=date_followed_latest') ?? '';
    expect(script).toContain("/following/?count=50&order=date_followed_latest'");
    expect(script).not.toContain('max_id');
    expect(script).not.toContain('date_followed_earliest');
    expect(script.match(/order=/g)).toHaveLength(1);
  });

  test.each([
    ['empty', ''],
    ['a second parameter', 'order=x&max_id=0'],
    ['a path', 'order=../x'],
    ['no value', 'order='],
    ['upper case or digits', 'order=Latest1'],
  ])('refuses %s: nothing is composed', (_name, param) => {
    expect(headScript('42', param)).toBeNull();
  });
});

describe('headRecord', () => {
  test('records the shape — status, flags, an offset cursor, keys — never rows or the ranking token', () => {
    const res = ok({ users: [{ pk: 7, username: 'secret' }, { pk: 8, username: 'other' }], next_max_id: '50', has_more: true,
      big_list: true, page_size: 50, status: 'ok', follow_ranking_token: 'tok-value' });
    const r = headRecord('order=date_followed_latest', res);
    expect(r).toEqual({ param: 'order=date_followed_latest', ok: true, status: 200, failure: null, rows: 2, nextMaxId: '50',
      nextMaxIdIsOffset: true, hasRankingToken: true, flags: { has_more: true, big_list: true, page_size: 50 },
      keys: ['big_list', 'follow_ranking_token', 'has_more', 'next_max_id', 'page_size', 'status', 'users'] });
    expect(JSON.stringify(r)).not.toMatch(/secret|other|tok-value/);
    expect(headPks(res)).toEqual(['7', '8']);
  });

  test('an opaque cursor is named, not recorded; a failure keeps its kind and no rows', () => {
    expect(headRecord('order=x', ok({ users: [], next_max_id: 'QVFE==' })).nextMaxId).toBe('(opaque)');
    const failed = { ok: false, kind: 'rate-limited', status: 429, envelope: null, detail: {} } as FetchResult;
    expect(headRecord('order=x', failed)).toMatchObject({ ok: false, status: 429, failure: 'rate-limited', rows: null, keys: [] });
    expect(headPks(failed)).toEqual([]);
  });
});
