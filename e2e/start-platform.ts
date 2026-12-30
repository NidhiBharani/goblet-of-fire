import { timed } from '@goblet/testing/platform';
import { randomBytes } from 'node:crypto';
import { compose, publishedAddress, removeRunnerImages, removeTrials } from './compose.js';

/**
 * Starts the whole platform with Docker Compose, and returns what removes it. Each run has its own
 * project name and a port Docker picks, so runs on one machine never meet. Tests inherit the
 * environment set here.
 */
export function startPlatform(kind: 'clean' | 'e2e'): () => void {
  const project = `gof-${kind}-${randomBytes(4).toString('hex')}`;
  Object.assign(process.env, {
    COMPOSE_PROJECT_NAME: project,
    // The runner images have names of their own, which runs would otherwise share.
    IMAGE_TAG: project,
    WEB_PORT: '0',
    INBOX_PORT: '0',
  });

  const remove = () => {
    compose('down', '--volumes', '--rmi', 'local', '--timeout', '5');
    removeTrials(project);
    removeRunnerImages(project);
  };
  try {
    if (kind === 'e2e')
      timed('build', () => {
        compose('build');
      });
    timed('start', () => {
      compose('up', '--wait', '--wait-timeout', '180');
    });
    process.env['PLATFORM_URL'] = publishedAddress();
  } catch (error) {
    // The migration log contains a one-time link.
    remove();
    throw error;
  }
  return remove;
}
