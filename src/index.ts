import 'dotenv/config';
import { logger } from './utils/logger';
import { runMigrations, closePool } from './services/database';
import { createBot } from './bot';

async function main(): Promise<void> {
  logger.info('Starting Telegram Task Bot...');

  // Validate required env vars
  const required = ['TELEGRAM_BOT_TOKEN', 'ANTHROPIC_API_KEY', 'DATABASE_URL'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    logger.error('Missing required environment variables', { missing });
    process.exit(1);
  }

  // Run database migrations
  try {
    await runMigrations();
    logger.info('Database migrations complete');
  } catch (err) {
    logger.error('Failed to run migrations', { error: (err as Error).message });
    process.exit(1);
  }

  // Create and start the bot
  const bot = createBot();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down...`);
    bot.stop();
    await closePool();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Start polling
  await bot.start({
    onStart: () => {
      logger.info('Bot is running and polling for updates');
    },
  });
}

main().catch((err) => {
  logger.error('Fatal error', { error: (err as Error).message, stack: (err as Error).stack });
  process.exit(1);
});
