import { TaskWithDirector, TaskPriority } from '../types';

const PRIORITY_EMOJI: Record<TaskPriority, string> = {
  high: '\u{1F534}',
  medium: '\u{1F7E1}',
  low: '\u{1F7E2}',
};

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pendiente',
  in_progress: 'En progreso',
  done: 'Completada',
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatTaskLine(task: TaskWithDirector): string {
  const emoji = PRIORITY_EMOJI[task.priority];
  const title = escapeHtml(task.title);
  const assignee = task.assigned_to_name ? ` → ${escapeHtml(task.assigned_to_name)}` : '';
  const dueDate = task.due_date ? ` (vence: ${task.due_date})` : '';
  const daysSinceCreation = Math.floor(
    (Date.now() - new Date(task.created_at).getTime()) / (1000 * 60 * 60 * 24)
  );
  const daysLabel = daysSinceCreation === 0 ? 'hoy' :
    daysSinceCreation === 1 ? 'hace 1 dia' :
    `hace ${daysSinceCreation} dias`;

  return `${emoji} <b>${title}</b>${assignee}${dueDate} <i>(${daysLabel})</i>`;
}

export function formatTaskList(tasks: TaskWithDirector[], header: string): string {
  if (tasks.length === 0) {
    return `${header}\n<i>No hay tareas.</i>`;
  }

  const lines = tasks.map((t) => `  • ${formatTaskLine(t)}`);
  return `${header}\n${lines.join('\n')}`;
}

export function formatDirectorTasks(
  directorName: string,
  tasks: TaskWithDirector[]
): string {
  const pending = tasks.filter((t) => t.status === 'pending');
  const inProgress = tasks.filter((t) => t.status === 'in_progress');

  const sections: string[] = [];
  sections.push(`<b>${escapeHtml(directorName)}</b>`);

  if (inProgress.length > 0) {
    sections.push(formatTaskList(inProgress, '\u{1F504} <b>En progreso:</b>'));
  }
  if (pending.length > 0) {
    sections.push(formatTaskList(pending, '\u{1F4CB} <b>Pendientes:</b>'));
  }

  if (inProgress.length === 0 && pending.length === 0) {
    sections.push('<i>Sin tareas pendientes.</i>');
  }

  return sections.join('\n');
}

export function formatWeeklyDigest(
  completed: TaskWithDirector[],
  inProgress: TaskWithDirector[],
  pending: TaskWithDirector[]
): string {
  const sections: string[] = [];

  sections.push('\u{1F4CA} <b>RESUMEN SEMANAL DE TAREAS</b>\n');

  sections.push(formatTaskList(
    completed,
    `\u2705 <b>Completadas esta semana (${completed.length}):</b>`
  ));

  sections.push('');

  sections.push(formatTaskList(
    inProgress,
    `\u{1F504} <b>En progreso (${inProgress.length}):</b>`
  ));

  sections.push('');

  sections.push(formatTaskList(
    pending,
    `\u{1F4CB} <b>Pendientes (${pending.length}):</b>`
  ));

  return sections.join('\n');
}

export function formatStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}
