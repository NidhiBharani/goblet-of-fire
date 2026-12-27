import type { PauseReason } from '@goblet/api/run-event';

/** Why a run is paused, in words. */
export function sayPauseReason(reason: PauseReason): string {
  return reason === 'project_budget' ? 'project budget reached' : reason;
}
