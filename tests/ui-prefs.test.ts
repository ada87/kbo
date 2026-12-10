import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UiPrefsStore } from '../src/ui/prefs';
import {
  defaultOpenMode,
  isMobileUserAgent,
  openModeFor,
  routeForVault,
} from '../src/web/shell/routing';
import {
  chordFromKeyboard,
  findBindingConflict,
  resolveBindings,
} from '../src/web/shell/commands';

function key(
  value: string,
  modifiers: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {},
) {
  return {
    key: value,
    ctrlKey: Boolean(modifiers.ctrl),
    metaKey: false,
    shiftKey: Boolean(modifiers.shift),
    altKey: Boolean(modifiers.alt),
  };
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-ui-prefs-'));
  try {
    const store = new UiPrefsStore({ path: join(root, 'ui.json') });

    const empty = await store.load();
    assert.deepEqual(empty, { version: 1, vaultModes: {} });

    const first = await store.markOpened('notes', 'agent');
    assert.equal(first.lastVaultId, 'notes');
    assert.equal(first.firstRunDone, true);
    assert.equal(first.vaultModes.notes, 'agent');

    const second = await store.update({
      lastVaultId: 'personal',
      vaultModes: { personal: 'reader' },
    });
    assert.equal(second.lastVaultId, 'personal');
    assert.equal(second.vaultModes.notes, 'agent');
    assert.equal(second.vaultModes.personal, 'reader');

    const third = await store.setVaultMode('notes', 'reader');
    assert.equal(third.vaultModes.notes, 'reader');

    await assert.rejects(() => store.setVaultMode('notes', 'bad' as never));

    const cleared = await store.update({ lastVaultId: null });
    assert.equal(cleared.lastVaultId, undefined);

    assert.equal(isMobileUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), true);
    assert.equal(isMobileUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
    assert.equal(defaultOpenMode(true), 'reader');
    assert.equal(defaultOpenMode(false), 'agent');
    assert.equal(
      openModeFor('notes', { version: 1, vaultModes: { notes: 'workspace' } }, false),
      'workspace',
    );
    const withKeymap = await store.update({
      keybindings: { 'settings.open': ['Ctrl+Alt+S'] },
    });
    assert.deepEqual(withKeymap.keybindings, { 'settings.open': ['Ctrl+Alt+S'] });
    assert.deepEqual((await store.load()).keybindings, {
      'settings.open': ['Ctrl+Alt+S'],
    });
    const resetKeymap = await store.update({ keybindings: {} });
    assert.equal(resetKeymap.keybindings, undefined);

    assert.equal(openModeFor('notes', undefined, true), 'reader');
    assert.equal(routeForVault('notes', 'agent'), '/assistant.html?vault=notes');
    assert.equal(routeForVault('notes', 'reader'), '/reader.html?vault=notes');
    assert.equal(routeForVault('notes', 'workspace'), '/workspace.html?vault=notes');
    assert.equal(chordFromKeyboard(key('r', { ctrl: true })), 'Ctrl+R');
    assert.equal(chordFromKeyboard(key('p', { ctrl: true })), 'Ctrl+P');
    assert.equal(
      chordFromKeyboard(key('p', { ctrl: true, shift: true })),
      'Ctrl+Shift+P',
    );
    assert.equal(
      chordFromKeyboard(key('f', { ctrl: true, shift: true })),
      'Ctrl+Shift+F',
    );
    assert.equal(chordFromKeyboard(key(',', { ctrl: true })), 'Ctrl+,');
    assert.equal(chordFromKeyboard(key('o', { ctrl: true })), 'Ctrl+O');
    assert.equal(chordFromKeyboard(key('F1')), 'F1');

    const bindings = resolveBindings(undefined);
    assert.ok(
      bindings.some(
        (binding) =>
          binding.id === 'shortcuts.open' &&
          binding.sequence.join(' ') === 'Ctrl+K Ctrl+S',
      ),
    );
    assert.ok(
      bindings.some(
        (binding) =>
          binding.id === 'theme.cycle' &&
          binding.sequence.join(' ') === 'Ctrl+K Ctrl+T',
      ),
    );
    assert.equal(
      findBindingConflict(bindings, ['Ctrl+R'], 'settings.open')?.id,
      'vault.switch',
    );
    assert.equal(
      findBindingConflict(bindings, ['Ctrl+R'], 'vault.switch'),
      undefined,
    );

    console.log('ui prefs: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
