import { randomBytes } from 'node:crypto';
import { startPlatform } from './start-platform.js';

/** Starts the platform with the canned model, and with the accounts and tasks made for tests. */
export default function globalSetup(): () => void {
  Object.assign(process.env, {
    // A developer's own .env must not change what is tested.
    COMPOSE_DISABLE_ENV_FILE: '1',
    POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
    // No test calls a real model.
    CANNED_MODEL: '1',
    // The Run tab test scripts eight provider faults while the proxy link still answers.
    PROXY_FAULTS_BEFORE_PAUSE: '10',
    ADMIN_EMAIL: 'mara@shop.example',
    TEST_TASKS: '1',
    WIDEST_NETWORK_POLICY: 'limited',
    TEST_ACCOUNTS_PASSWORD: randomBytes(16).toString('hex'),
    // Not a platform setting: the password the first test gives the admin.
    ADMIN_PASSWORD: randomBytes(16).toString('hex'),
  });
  return startPlatform('e2e', '--build');
}
