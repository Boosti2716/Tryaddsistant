import cron from 'node-cron';
import { logger } from '../utils/logger';
import { formatWeeklyDigest } from '../utils/format';
import { getAllTasksGroupedByStatus, getTasksCompletedSince } from './database';
import { TaskWithDirector } from '../types';

export async function buildDigestMessage(): Promise<string> {
  // Get last Monday at 00:00
  const now = new Date();
  const lastMonday = new Date(now);
  lastMonday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  lastMonday.setHours(0, 0, 0, 0);

  const completedThisWeek = await getTasksCompletedSince(lastMonday);

  const { inProgress, pending } = await getAllTasksGroupedByStatus();

  return formatWeeklyDigest(completedThisWeek, inProgress, pending);
}

export function startDigestCron(
  sendMessage: (chatId: string, text: string) => Promise<void>
): void {
  const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID;

  if (!groupChatId) {
    logger.warn('TELEGRAM_GROUP_CHAT_ID not set — weekly digest will not be sent automatically');
    return;
  }

  // Every Sunday at 9:00 AM Mexico City time
  cron.schedule('0 9 * * 0', async () => {
    logger.info('Running weekly digest cron job');
    try {
      const message = await buildDigestMessage();
      await sendMessage(groupChatId, message);
      logger.info('Weekly digest sent successfully');
    } catch (err) {
      logger.error('Failed to send weekly digest', { error: (err as Error).message });
    }
  }, {
    timezone: 'America/Mexico_City',
  });

  logger.info('Weekly digest cron scheduled: Sundays at 9:00 AM (America/Mexico_City)');
}
