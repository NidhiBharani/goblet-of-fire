import { createApp } from './app.js';
import { readSettingsOrExit } from './settings.js';

const app = await createApp(readSettingsOrExit(process.env));
await app.listen(3000);
