import { startGateway } from './gateway.js';
import { readSettingsOrExit } from './settings.js';

await startGateway(readSettingsOrExit(process.env), { chat: 3000, control: 3001 });
