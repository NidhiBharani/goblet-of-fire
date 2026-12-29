import type { ActivityPage } from '@goblet/api/platform';
import { counted, inWords, plainWords } from '../ui/words';

type Entry = ActivityPage['entries'][number];

/** What the person did, after their name: "Mara" "invited ruth@shop.example". */
export function deed({
  action,
  accountId,
  targetId,
  targetName: target,
  targetKind,
  detail,
}: Entry): string {
  const role = inWords(detail);
  switch (action) {
    case 'signed_in':
      return 'signed in';
    case 'invited':
      return `invited ${target}`;
    case 'role_given':
      return accountId === targetId ? `took the ${role} role` : `gave ${target} the ${role} role`;
    case 'role_removed':
      return `removed the ${role} role from ${target}`;
    case 'role_saved':
      return `saved the role ${target}`;
    case 'role_deleted':
      return `deleted the role ${target}`;
    case 'account_deactivated':
      return `deactivated ${target}`;
    case 'items_transferred':
      return `transferred ${counted(Number(detail), 'item')} to ${target}`;
    case 'task_accepted':
      return `accepted the task ${target}`;
    case 'model_approved':
      return `approved the model ${target}`;
    case 'setting_changed':
      return `changed a setting: ${targetKind === 'assignment' ? inWords(target) : target}`;
    case 'config_made_live':
      return `made ${target} live`;
    case 'experiment_started':
      return `started ${target}`;
    case 'item_renamed':
      return `renamed the ${plainWords(targetKind)} ${target} to ${detail}`;
    case 'item_disabled':
      return `disabled the ${plainWords(targetKind)} ${target}`;
    case 'item_enabled':
      return `enabled the ${plainWords(targetKind)} ${target}`;
    case 'item_archived':
      return `archived the ${plainWords(targetKind)} ${target}`;
    case 'item_restored':
      return `restored the ${plainWords(targetKind)} ${target}`;
    case 'item_deleted':
      return `deleted the ${plainWords(targetKind)} ${target}`;
  }
}

/** The rest of an entry in the full log, where the action and the target have columns of their own. */
export function detailOf({ action, targetKind, detail }: Entry): string {
  switch (action) {
    case 'item_renamed':
      return 'New name: ' + detail;
    case 'item_disabled':
    case 'item_enabled':
    case 'item_archived':
    case 'item_restored':
    case 'item_deleted':
      return inWords(targetKind);
    case 'items_transferred':
      return counted(Number(detail), 'item');
    case 'setting_changed':
      return detail && `Version ${detail}`;
    default:
      return inWords(detail);
  }
}
