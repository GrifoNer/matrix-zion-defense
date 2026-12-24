import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { createStore } from './store.js';
import { TokenService } from './tokens.js';

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(`[config] ${error.message}`);
    process.exit(1);
  }

  const db = createDatabase(config.dbPath);
  const store = createStore(db);
  const tokens = new TokenService(config);
  const app = createApp({ store, config, tokens });

  const server = app.listen(config.port, () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : config.port;
    console.log(`«Матрица: Защита Зиона» запущена: http://localhost:${port}`);
    console.log(`Режим: ${config.nodeEnv}; БД: ${config.dbPath}`);
  });

  let closing = false;
  function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`\nПолучен ${signal}, завершаем работу...`);
    server.close(() => {
      store.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
