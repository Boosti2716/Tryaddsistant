import { Bot, Context, InputFile } from 'grammy';
import { logger } from './utils/logger';
import { formatTaskList, formatDirectorTasks, escapeHtml } from './utils/format';
import { transcribeVoiceNote } from './services/transcription';
import { interpretMessage } from './services/ai-interpreter';
import { buildDigestMessage, startDigestCron } from './services/digest';
import {
  getDirectorByTelegramId,
  getAllDirectors,
  getTasksForDirector,
  getAllPendingTasks,
  createTask,
  updateTask,
  completeTask,
  getDirectorByName,
  findTaskByFuzzyTitle,
} from './services/database';
import {
  Director,
  CreateTaskAction,
  UpdateTaskAction,
  CompleteTaskAction,
  ListTasksAction,
  TaskAction,
} from './types';

let bot: Bot;

export function createBot(): Bot {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is required');
  }

  bot = new Bot(token);

  // ─── Auth middleware ───
  bot.use(async (ctx, next) => {
    const telegramId = ctx.from?.id;
    if (!telegramId) return;

    const director = await getDirectorByTelegramId(telegramId);
    if (!director) {
      await ctx.reply('No estas autorizado para usar este bot.');
      return;
    }

    // Store director in context for handlers
    (ctx as ContextWithDirector).director = director;
    await next();
  });

  // ─── Commands ───
  bot.command('ayuda', handleHelp);
  bot.command('mis_tareas', handleMyTasks);
  bot.command('todas', handleAllTasks);
  bot.command('resumen', handleDigest);
  bot.command('start', handleHelp);

  // ─── Voice notes ───
  bot.on('message:voice', handleVoice);

  // ─── Text messages ───
  bot.on('message:text', handleText);

  // ─── Error handler ───
  bot.catch((err) => {
    logger.error('Bot error', { error: err.message, stack: err.stack });
  });

  // ─── Start digest cron ───
  startDigestCron(async (chatId: string, text: string) => {
    await bot.api.sendMessage(chatId, text, { parse_mode: 'HTML' });
  });

  return bot;
}

// ─── Extended context ───

interface ContextWithDirector extends Context {
  director: Director;
}

function getDirector(ctx: Context): Director {
  return (ctx as ContextWithDirector).director;
}

// ─── Command Handlers ───

async function handleHelp(ctx: Context): Promise<void> {
  const message = `\u{1F4CB} <b>Comandos disponibles:</b>

/mis_tareas — Ver mis tareas pendientes y en progreso
/todas — Ver todas las tareas pendientes del equipo
/resumen — Generar el resumen semanal ahora
/ayuda — Mostrar este mensaje

\u{1F3A4} Tambien puedes enviarme <b>notas de voz</b> o <b>mensajes de texto</b> para:
  \u2022 Crear nuevas tareas
  \u2022 Actualizar tareas existentes
  \u2022 Marcar tareas como completadas
  \u2022 Consultar el estado de las tareas`;

  await ctx.reply(message, { parse_mode: 'HTML' });
}

async function handleMyTasks(ctx: Context): Promise<void> {
  const director = getDirector(ctx);

  try {
    const tasks = await getTasksForDirector(director.id);
    const formatted = formatDirectorTasks(director.full_name, tasks);
    await ctx.reply(formatted, { parse_mode: 'HTML' });
  } catch (err) {
    logger.error('Error fetching user tasks', { error: (err as Error).message });
    await ctx.reply('Tengo un problema tecnico. Intenta de nuevo en unos minutos.');
  }
}

async function handleAllTasks(ctx: Context): Promise<void> {
  try {
    const tasks = await getAllPendingTasks();

    if (tasks.length === 0) {
      await ctx.reply('\u{1F389} No hay tareas pendientes. \u00A1Todo al dia!');
      return;
    }

    const formatted = formatTaskList(tasks, '\u{1F4CB} <b>Todas las tareas activas:</b>');
    await ctx.reply(formatted, { parse_mode: 'HTML' });
  } catch (err) {
    logger.error('Error fetching all tasks', { error: (err as Error).message });
    await ctx.reply('Tengo un problema tecnico. Intenta de nuevo en unos minutos.');
  }
}

async function handleDigest(ctx: Context): Promise<void> {
  try {
    const message = await buildDigestMessage();
    await ctx.reply(message, { parse_mode: 'HTML' });
  } catch (err) {
    logger.error('Error generating digest', { error: (err as Error).message });
    await ctx.reply('No pude generar el resumen. Intenta de nuevo en unos minutos.');
  }
}

// ─── Voice Handler ───

async function handleVoice(ctx: Context): Promise<void> {
  const director = getDirector(ctx);
  const voice = ctx.message?.voice;

  if (!voice) return;

  // Check duration
  if (voice.duration < 1) {
    await ctx.reply(
      'No pude entender el audio. \u00BFPodrias intentar de nuevo con un mensaje mas claro?'
    );
    return;
  }

  if (voice.duration > 300) {
    await ctx.reply(
      'El audio es demasiado largo (maximo 5 minutos). \u00BFPuedes dividirlo en mensajes mas cortos?'
    );
    return;
  }

  await ctx.reply('\u{1F3A7} Procesando tu nota de voz...');

  try {
    // Download the voice file
    const file = await ctx.api.getFile(voice.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`;
    const response = await fetch(fileUrl);
    const buffer = Buffer.from(await response.arrayBuffer());

    // Transcribe
    const transcription = await transcribeVoiceNote(buffer, ctx.message!.message_id);

    if (!transcription.success) {
      await ctx.reply(
        'No pude entender el audio. \u00BFPodrias intentar de nuevo con un mensaje mas claro?'
      );
      return;
    }

    logger.info('Voice transcribed', {
      director: director.full_name,
      text: transcription.text.substring(0, 100),
    });

    // Process through AI
    await processMessage(ctx, director, transcription.text);
  } catch (err) {
    logger.error('Voice processing error', { error: (err as Error).message });
    await ctx.reply('Hubo un error procesando tu nota de voz. Intenta de nuevo.');
  }
}

// ─── Text Handler ───

async function handleText(ctx: Context): Promise<void> {
  const director = getDirector(ctx);
  const text = ctx.message?.text;

  if (!text) return;

  // In group chats, only respond to mentions or replies to the bot
  if (ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup') {
    const botUsername = ctx.me?.username;
    const isReplyToBot = ctx.message?.reply_to_message?.from?.id === ctx.me?.id;
    const isMentioned = botUsername && text.includes(`@${botUsername}`);

    if (!isReplyToBot && !isMentioned) return;
  }

  // Skip if it starts with / (already handled by command handlers)
  if (text.startsWith('/')) return;

  try {
    await processMessage(ctx, director, text);
  } catch (err) {
    logger.error('Text processing error', { error: (err as Error).message });
    await ctx.reply('Hubo un error procesando tu mensaje. Intenta de nuevo.');
  }
}

// ─── Core Processing ───

async function processMessage(
  ctx: Context,
  director: Director,
  messageText: string
): Promise<void> {
  // Gather context for Claude
  const [allDirectors, currentTasks] = await Promise.all([
    getAllDirectors(),
    getAllPendingTasks(),
  ]);

  // Send to AI
  const aiResponse = await interpretMessage(director, allDirectors, currentTasks, messageText);

  // Execute actions
  const executionNotes: string[] = [];

  for (const action of aiResponse.actions) {
    try {
      const note = await executeAction(action, director, allDirectors, messageText);
      if (note) executionNotes.push(note);
    } catch (err) {
      logger.error('Action execution failed', {
        action: action.type,
        error: (err as Error).message,
      });
      executionNotes.push(`\u26A0\uFE0F Error ejecutando accion: ${action.type}`);
    }
  }

  // Build final reply
  let reply = aiResponse.confirmation_message;

  // For list_tasks actions, append the task list
  for (const action of aiResponse.actions) {
    if (action.type === 'list_tasks') {
      const listResult = await buildTaskListReply(action, allDirectors);
      if (listResult) {
        reply += '\n\n' + listResult;
      }
    }
  }

  if (executionNotes.length > 0) {
    reply += '\n\n' + executionNotes.join('\n');
  }

  await ctx.reply(reply, { parse_mode: 'HTML' });
}

async function executeAction(
  action: TaskAction,
  director: Director,
  allDirectors: Director[],
  rawTranscript: string
): Promise<string | null> {
  switch (action.type) {
    case 'create_task':
      return executeCreateTask(action, director, allDirectors);

    case 'update_task':
      return executeUpdateTask(action, director, allDirectors, rawTranscript);

    case 'complete_task':
      return executeCompleteTask(action, director, rawTranscript);

    case 'clarification':
      // No database action needed — the confirmation_message has the question
      return null;

    case 'list_tasks':
      // Handled separately in processMessage
      return null;

    default:
      return null;
  }
}

async function executeCreateTask(
  action: CreateTaskAction,
  director: Director,
  allDirectors: Director[]
): Promise<string | null> {
  let assignedToId: string | null = null;

  if (action.assigned_to_name) {
    const assignee = await getDirectorByName(action.assigned_to_name);
    if (assignee) {
      assignedToId = assignee.id;
    } else {
      return `\u26A0\uFE0F No encontre al director "${escapeHtml(action.assigned_to_name)}" para asignar la tarea.`;
    }
  }

  await createTask({
    title: action.title,
    description: action.description,
    priority: action.priority,
    assigned_to: assignedToId,
    created_by: director.id,
    due_date: action.due_date,
  });

  return null;
}

async function executeUpdateTask(
  action: UpdateTaskAction,
  director: Director,
  allDirectors: Director[],
  rawTranscript: string
): Promise<string | null> {
  let assignedToId: string | undefined;

  if (action.changes.assigned_to_name) {
    const assignee = await getDirectorByName(action.changes.assigned_to_name);
    if (assignee) {
      assignedToId = assignee.id;
    } else {
      return `\u26A0\uFE0F No encontre al director "${escapeHtml(action.changes.assigned_to_name)}".`;
    }
  }

  const changes = {
    ...action.changes,
    assigned_to: assignedToId,
  };
  // Remove the name field since we resolved it to an ID
  delete (changes as Record<string, unknown>).assigned_to_name;

  const result = await updateTask(action.task_id, changes, director.id, rawTranscript);

  if (!result) {
    return `\u26A0\uFE0F No encontre la tarea con ID ${action.task_id}. Puede que ya haya sido eliminada.`;
  }

  return null;
}

async function executeCompleteTask(
  action: CompleteTaskAction,
  director: Director,
  rawTranscript: string
): Promise<string | null> {
  const result = await completeTask(
    action.task_id,
    action.comment,
    director.id,
    rawTranscript
  );

  if (!result) {
    return `\u26A0\uFE0F No encontre la tarea con ID ${action.task_id}.`;
  }

  return null;
}

async function buildTaskListReply(
  action: ListTasksAction,
  allDirectors: Director[]
): Promise<string | null> {
  if (action.director_name) {
    const targetDirector = await getDirectorByName(action.director_name);
    if (!targetDirector) {
      return `No encontre al director "${escapeHtml(action.director_name)}".`;
    }
    const tasks = await getTasksForDirector(targetDirector.id);
    return formatDirectorTasks(targetDirector.full_name, tasks);
  }

  const tasks = await getAllPendingTasks();
  if (tasks.length === 0) {
    return '\u{1F389} No hay tareas pendientes. \u00A1Todo al dia!';
  }
  return formatTaskList(tasks, '\u{1F4CB} <b>Tareas activas:</b>');
}

export function getBot(): Bot {
  return bot;
}
