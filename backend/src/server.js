// Server bootstrap.
import { createApp } from './app.js';
import { config } from './config/env.js';
import { logger } from './utils/logger.js';
import { pool } from './db/pool.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(`FundTrace API listening on http://localhost:${config.port} (${config.env})`);
});

async function shutdown(signal) {
  logger.info(`${signal} received — shutting down`);
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
