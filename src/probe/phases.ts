/**
 * Probe phases that run INSTEAD of the health reads (each module's header says
 * exactly what it asks Instagram for). `probe-main.ts` dispatches here before
 * `health`.
 */

import type { InstagramTab } from '@/adapter/tab';
import { followingHeadProbe } from '@/probe/list-head';
import { traffic } from '@/probe/traffic';
import { unfollowHoverProbe } from '@/probe/unfollow-hover';

export const SOLO_PHASES: Record<string, (tab: InstagramTab, out: string) => Promise<void>> = {
  /**
   * Passive: browse like a person and record every API exchange Instagram's
   * OWN client makes (endpoints, headers, GraphQL operations, body shapes).
   * Composes no request — the first move when an endpoint dies.
   */
  traffic,
  /**
   * Geometry of the unfollow controls — under the cursor, during hydration, and
   * while the menu opens. Opens the menu, never confirms (`EPO_PROBE_TARGET`).
   */
  'unfollow-hover': unfollowHoverProbe,
  /**
   * ONE request: the plain-form head of our own following list with one `EPO_PROBE_PARAM` key=value (a sort order
   * to test as a newest-first head). No health visit, no retry, no second page.
   */
  'following-head': followingHeadProbe,
};
