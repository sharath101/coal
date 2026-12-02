import { change } from '../core/db/change';
import { AppError } from '../core/http/errors';
import { systemContext } from '../core/http/context';
import { createRuntime } from '../runtime';
import { createUser, userSnapshot } from '../modules/users/service';

/**
 * Makes the admin account (docs/roles-and-access.md#the-admin): the one who sets COAL up for the
 * people who use it, and sees none of what it holds. It can't be made at sign-up.
 *
 *   pnpm --filter @coal/backend admin:create "Asha"
 *
 * The chart has one admin seat, so a second run is refused. Sign in with the name, like everyone
 * for now (docs/roles-and-access.md#accounts-for-now).
 */
const name = process.argv.slice(2).join(' ').trim();
if (!name) {
  console.error('Give the admin a name: pnpm --filter @coal/backend admin:create "<name>"');
  process.exit(1);
}

const runtime = await createRuntime();
const ctx = systemContext(runtime.deps.config.orgId, 'admin');
let failed = false;
try {
  const user = await change(runtime.deps.db, ctx, async (tx, log) => {
    const made = await createUser(
      tx,
      ctx.orgId,
      { name, positionKey: 'admin' },
      { reserved: true },
    );
    log.audit({
      action: 'user.signed_up',
      recordType: 'user',
      recordId: made.id,
      after: userSnapshot(made),
    });
    return made;
  });
  console.log(`Made the admin "${user.name}". Sign in with that name.`);
} catch (error) {
  failed = true;
  console.error(error instanceof AppError ? error.message : error);
} finally {
  await runtime.pool.end();
}
process.exit(failed ? 1 : 0);
