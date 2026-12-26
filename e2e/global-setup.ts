import { randomBytes } from 'node:crypto';
import { compose, publishedAddress, removeRunnerImages, removeTrials } from './compose.js';

/**
 * Starts the whole platform from the Compose file, as a person would. Each run has its own project
 * name and a port Docker picks, so runs on one machine never meet. Tests inherit this environment.
 */
export default function globalSetup(): () => void {
  const project = `gof-e2e-${randomBytes(4).toString('hex')}`;
  Object.assign(process.env, {
    COMPOSE_PROJECT_NAME: project,
    // The runner images have names of their own, which runs would otherwise share.
    IMAGE_TAG: project,
    // A developer's own .env must not change what is tested.
    COMPOSE_DISABLE_ENV_FILE: '1',
    POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
    WEB_PORT: '0',
    // No test calls a real model.
    CANNED_MODEL: '1',
    ADMIN_EMAIL: 'mara@shop.example',
    TEST_TASKS: '1',
    WIDEST_NETWORK_POLICY: 'limited',
    TEST_ACCOUNTS_PASSWORD: randomBytes(16).toString('hex'),
    // Not a platform setting: the password the first test gives the admin.
    ADMIN_PASSWORD: randomBytes(16).toString('hex'),
  });

  const remove = () => {
    compose('down', '--volumes', '--rmi', 'local', '--timeout', '5');
    removeTrials(project);
    removeRunnerImages(project);
  };
  try {
    compose('up', '--build', '--wait', '--wait-timeout', '180');
    process.env['PLATFORM_URL'] = publishedAddress();
  } catch (error) {
    try {
      compose('logs');
    } finally {
      remove();
    }
    throw error;
  }
  return remove;
}
