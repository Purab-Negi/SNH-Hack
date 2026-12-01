import { engine } from '../sync/instance.ts';
import { signOut } from '../sync/account.ts';

/** Sign out of this browser. Unsynced changes stay queued on the device for the next sign-in. */
export async function signOutHere(): Promise<void> {
  const n = engine.pending.length;
  if (
    n > 0 &&
    !window.confirm(
      `${n} change${n > 1 ? 's haven’t' : ' hasn’t'} synced yet. ${n > 1 ? 'They' : 'It'} will stay on this device and sync when ${engine.me.user} signs in here again. Sign out anyway?`,
    )
  )
    return;
  await signOut();
  location.reload();
}
