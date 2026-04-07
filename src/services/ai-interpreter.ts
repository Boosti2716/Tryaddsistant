import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../utils/logger';
import {
  Director,
  TaskWithDirector,
  AIResponse,
  TaskAction,
} from '../types';

const client = new Anthropic();

const SYSTEM_PROMPT = `Eres un asistente de gestion de tareas para directivos de una empresa. Tu trabajo es interpretar mensajes (texto o transcripciones de notas de voz) y determinar que acciones tomar sobre las tareas del equipo.

REGLAS IMPORTANTES:
1. Analiza el mensaje en el contexto de las tareas existentes del usuario y del equipo.
2. Determina la intencion: crear tareas nuevas, actualizar existentes, marcarlas como completadas, o simplemente consultar.
3. Para actualizaciones, usa coincidencia aproximada en titulo/descripcion — las transcripciones de voz no tendran IDs exactos.
4. Responde UNICAMENTE con JSON valido. Sin markdown, sin backticks, sin texto adicional.
5. El campo "confirmation_message" debe estar en espanol y ser conversacional y amigable.
6. Si la intencion es ambigua, devuelve una accion de tipo "clarification" con una pregunta.
7. Si el mensaje es casual (saludos, temas no relacionados), devuelve un array de acciones vacio con un confirmation_message amigable.
8. Cuando el usuario pregunta por las tareas de alguien sin querer modificar nada, usa la accion "list_tasks".
9. Puedes devolver MULTIPLES acciones en un solo mensaje (por ejemplo, completar una tarea Y crear otra nueva).
10. Para fechas relativas como "el viernes", "la proxima semana", "manana", calcula la fecha exacta basandote en la fecha actual proporcionada.
11. Si el usuario menciona un nombre de persona para asignar una tarea, usa el campo "assigned_to_name" con el nombre tal como lo dijo. El sistema lo resolvera al director correcto.

ESQUEMA DE RESPUESTA:
{
  "actions": [
    {
      "type": "create_task",
      "title": "string - titulo conciso de la tarea",
      "description": "string | null - descripcion mas detallada si la hay",
      "priority": "low" | "medium" | "high",
      "assigned_to_name": "string | null - nombre del director asignado",
      "due_date": "YYYY-MM-DD | null - fecha limite"
    },
    {
      "type": "update_task",
      "task_id": "uuid - ID de la tarea a actualizar",
      "changes": {
        "title": "string (opcional)",
        "description": "string (opcional)",
        "status": "pending" | "in_progress" | "done" (opcional),
        "priority": "low" | "medium" | "high" (opcional)",
        "assigned_to_name": "string (opcional)",
        "due_date": "YYYY-MM-DD | null (opcional)"
      }
    },
    {
      "type": "complete_task",
      "task_id": "uuid - ID de la tarea completada",
      "comment": "string | null - comentario sobre la finalizacion"
    },
    {
      "type": "clarification",
      "question": "string - pregunta para el usuario"
    },
    {
      "type": "list_tasks",
      "director_name": "string | null - nombre del director cuyas tareas listar, null para todas"
    }
  ],
  "confirmation_message": "string - mensaje en espanol confirmando lo que entendiste y las acciones tomadas"
}`;

function buildUserMessage(
  directorName: string,
  directorRole: string,
  allDirectors: Director[],
  currentTasks: TaskWithDirector[],
  messageText: string,
  today: string
): string {
  const directorsInfo = allDirectors
    .map((d) => `- ${d.full_name} (${d.role})`)
    .join('\n');

  const tasksInfo = currentTasks.length > 0
    ? currentTasks
        .map((t) => {
          const assignee = t.assigned_to_name ?? 'sin asignar';
          const due = t.due_date ? ` | vence: ${t.due_date}` : '';
          return `- [${t.id}] "${t.title}" | estado: ${t.status} | prioridad: ${t.priority} | asignado a: ${assignee}${due}`;
        })
        .join('\n')
    : '(No hay tareas pendientes o en progreso)';

  return `FECHA ACTUAL: ${today}

USUARIO: ${directorName} (${directorRole})

DIRECTIVOS DEL EQUIPO:
${directorsInfo}

TAREAS ACTUALES (pendientes y en progreso):
${tasksInfo}

MENSAJE DEL USUARIO:
${messageText}`;
}

export async function interpretMessage(
  director: Director,
  allDirectors: Director[],
  currentTasks: TaskWithDirector[],
  messageText: string
): Promise<AIResponse> {
  const today = new Date().toISOString().split('T')[0];

  const userMessage = buildUserMessage(
    director.full_name,
    director.role,
    allDirectors,
    currentTasks,
    messageText,
    today
  );

  try {
    const response = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages: [
        { role: 'user', content: userMessage },
      ],
    });

    const textBlock = response.content.find((block) => block.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      throw new Error('No text content in Claude response');
    }

    const rawText = textBlock.text.trim();

    // Try to parse as JSON, stripping potential markdown fences
    let jsonText = rawText;
    if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }

    const parsed = JSON.parse(jsonText) as AIResponse;

    // Validate structure
    if (!Array.isArray(parsed.actions) || typeof parsed.confirmation_message !== 'string') {
      throw new Error('Invalid response structure from Claude');
    }

    // Validate each action type
    for (const action of parsed.actions) {
      if (!isValidAction(action)) {
        logger.warn('Invalid action in Claude response, filtering out', { action });
      }
    }

    parsed.actions = parsed.actions.filter(isValidAction);

    logger.info('AI interpretation complete', {
      actionCount: parsed.actions.length,
      actionTypes: parsed.actions.map((a) => a.type),
    });

    return parsed;
  } catch (err) {
    const error = err as Error;
    logger.error('AI interpretation failed', {
      error: error.message,
      director: director.full_name,
    });

    return {
      actions: [],
      confirmation_message: 'No pude procesar tu mensaje, intenta de nuevo o reformulalo.',
    };
  }
}

function isValidAction(action: TaskAction): boolean {
  if (!action || typeof action.type !== 'string') return false;

  switch (action.type) {
    case 'create_task':
      return typeof action.title === 'string' && action.title.length > 0;
    case 'update_task':
      return typeof action.task_id === 'string' && typeof action.changes === 'object';
    case 'complete_task':
      return typeof action.task_id === 'string';
    case 'clarification':
      return typeof action.question === 'string';
    case 'list_tasks':
      return true;
    default:
      return false;
  }
}
