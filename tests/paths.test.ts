import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  defaultAiFile,
  defaultAiKeysFile,
  defaultAiModelsFile,
  defaultAiSessionsDir,
  defaultBaseRoot,
  defaultSecretsFile,
  defaultSecretsUnlockFile,
  defaultUiFile,
  kboHome,
  kboPath,
} from '../src/paths';

function withHome(home: string): NodeJS.ProcessEnv {
  return { KBO_HOME: home };
}

function main(): void {
  const home = join('/tmp', 'kbo-home');

  assert.equal(kboHome({}), join(homedir(), '.kbo'));
  assert.equal(kboHome(withHome(home)), home);
  assert.equal(kboHome({ KBO_HOME: '   ' }), join(homedir(), '.kbo'));
  assert.equal(kboPath('ui.json', withHome(home)), join(home, 'ui.json'));

  assert.equal(defaultBaseRoot(withHome(home)), join(home, 'base'));
  assert.equal(defaultBaseRoot({ ...withHome(home), KBO_BASE_ROOT: '/data/base' }), '/data/base');

  assert.equal(defaultUiFile(withHome(home)), join(home, 'ui.json'));
  assert.equal(defaultAiFile(withHome(home)), join(home, 'ai.json'));
  assert.equal(
    defaultAiSessionsDir(withHome(home)),
    join(home, 'ai', 'sessions'),
  );
  assert.equal(defaultAiModelsFile(withHome(home)), join(home, 'ai', 'models.json'));
  assert.equal(defaultSecretsFile(withHome(home)), join(home, 'secrets.enc'));
  assert.equal(defaultAiKeysFile(withHome(home)), join(home, 'ai-keys.bin'));
  assert.equal(
    defaultSecretsUnlockFile(withHome(home)),
    join(home, 'secrets-unlock.bin'),
  );

  // Per-file overrides win over KBO_HOME.
  assert.equal(
    defaultUiFile({ ...withHome(home), KBO_UI_FILE: '/tmp/ui.json' }),
    '/tmp/ui.json',
  );
  assert.equal(
    defaultAiSessionsDir({ ...withHome(home), KBO_AI_SESSIONS_DIR: '/tmp/sessions' }),
    '/tmp/sessions',
  );
  assert.equal(
    defaultSecretsFile({ ...withHome(home), KBO_SECRETS_FILE: '/tmp/secrets.enc' }),
    '/tmp/secrets.enc',
  );

  console.log('paths: ok');
}

main();
