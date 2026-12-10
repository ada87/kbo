import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecretSession } from '../src/secrets/session';
import { SecretStore, SecretStoreError } from '../src/secrets/store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-secret-session-'));
  const session = new SecretSession(new SecretStore(join(root, 'secrets.enc')));

  try {
    const initial = await session.status();
    assert.equal(initial.initialized, false);
    assert.equal(initial.unlocked, false);

    await assert.rejects(
      () => session.list(),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'LOCKED',
    );

    const initialized = await session.init('device-password');
    assert.equal(initialized.initialized, true);
    assert.equal(initialized.unlocked, true);

    await session.save({
      id: 'apple-asc',
      name: 'Apple App Store Connect',
      scope: 'service:apple',
      fields: { issuerId: 'issuer', keyId: 'key', p8: 'p8' },
    });

    const listed = await session.list();
    assert.equal(listed[0]?.id, 'apple-asc');
    assert.deepEqual(listed[0]?.fieldNames, ['issuerId', 'keyId', 'p8']);

    const revealed = await session.reveal('apple-asc');
    assert.equal(revealed.fields.keyId, 'key');

    const locked = await session.lock();
    assert.equal(locked.unlocked, false);
    await assert.rejects(
      () => session.reveal('apple-asc'),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'LOCKED',
    );

    await assert.rejects(
      () => session.unlock('wrong-password'),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'INVALID_PASSPHRASE',
    );

    const unlocked = await session.unlock('device-password');
    assert.equal(unlocked.unlocked, true);
    assert.equal((await session.list()).length, 1);

    const changed = await session.changePassphrase('device-password', 'new-device-password');
    assert.equal(changed.unlocked, true);
    await session.lock();
    await assert.rejects(
      () => session.unlock('device-password'),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'INVALID_PASSPHRASE',
    );
    await session.unlock('new-device-password');
    assert.equal((await session.list()).length, 1);

    await assert.rejects(
      () => session.changePassphrase('wrong-password', 'another-password'),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'INVALID_PASSPHRASE',
    );
    await assert.rejects(
      () => session.changePassphrase('new-device-password', 'short'),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'INVALID_INPUT',
    );

    await session.disable();
    const disabled = await session.status();
    assert.equal(disabled.initialized, false);
    assert.equal(disabled.unlocked, false);
    await assert.rejects(
      () => session.list(),
      (error: unknown) => error instanceof SecretStoreError && error.code === 'LOCKED',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  console.log('secret session: ok');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
