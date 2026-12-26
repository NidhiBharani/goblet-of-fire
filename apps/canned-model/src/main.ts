import { createApp } from './app.js';
import { readScriptFoldersOrExit } from './settings.js';

const app = await createApp(readScriptFoldersOrExit(process.env));
await app.listen(3000);
