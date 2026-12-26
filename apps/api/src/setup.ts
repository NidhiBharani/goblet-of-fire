import { readSettingsOrExit } from './settings.js';
import { setUp } from './setup/set-up.js';

await setUp(readSettingsOrExit(process.env), {
  newLink: process.argv.includes('--new-link'),
  write: (line) => {
    console.log(line);
  },
});
