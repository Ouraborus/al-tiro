import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = composeApp(config);

app.listen(config.port, () => {
  console.log(`Al Tiro API listening on :${config.port} (adapters: ${config.adapters})`);
});
