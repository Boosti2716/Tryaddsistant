import { Pool, PoolClient } from 'pg';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../utils/logger';
import {
  Director,
  Task,
  TaskWithDirector,
  CreateTaskData,
  UpdateTaskData,
} from '../types';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
  logger.error('Unexpected database pool error', { error: err.message });
});

// ─── Migrations ───

export async function runMigrations(): Promise<void> {
  const migrationsDir = path.join(__dirname, '..', 'db', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(filePath, 'utf-8');
    try {
      await pool.query(sql);
      logger.info(`Migration applied: ${file}`);
    } catch (err) {
      const error = err as Error;
      logger.error(`Migration failed: ${file}`, { error: error.message });
      throw err;
    }
  }
}

// ─── Transaction helper ───

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ─── Directors ───

export async function getDirectorByTelegramId(telegramId: number): Promise<Director | null> {
  const result = await pool.query<Director>(
    'SELECT * FROM directors WHERE telegram_id = $1 AND is_active = true',
    [telegramId]
  );
  return result.rows[0] ?? null;
}

export async function getAllDirectors(): Promise<Director[]> {
  const result = await pool.query<Director>(
    'SELECT * FROM directors WHERE is_active = true ORDER BY full_name'
  );
  return result.rows;
}

export async function getDirectorByName(name: string): Promise<Director | null> {
  const result = await pool.query<Director>(
    `SELECT * FROM directors
     WHERE is_active = true
       AND (
         LOWER(full_name) LIKE LOWER($1)
         OR LOWER(split_part(full_name, ' ', 1)) = LOWER($2)
       )
     LIMIT 1`,
    [`%${name}%`, name]
  );
  return result.rows[0] ?? null;
}

// ─── Tasks ───

export async function getTasksForDirector(
  directorId: string,
  statuses: string[] = ['pending', 'in_progress']
): Promise<TaskWithDirector[]> {
  const result = await pool.query<TaskWithDirector>(
    `SELECT t.*,
            da.full_name AS assigned_to_name,
            dc.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN directors da ON t.assigned_to = da.id
     JOIN directors dc ON t.created_by = dc.id
     WHERE (t.assigned_to = $1 OR t.created_by = $1)
       AND t.status = ANY($2)
     ORDER BY
       CASE t.priority
         WHEN 'high' THEN 1
         WHEN 'medium' THEN 2
         WHEN 'low' THEN 3
       END,
       t.created_at DESC`,
    [directorId, statuses]
  );
  return result.rows;
}

export async function getAllPendingTasks(): Promise<TaskWithDirector[]> {
  const result = await pool.query<TaskWithDirector>(
    `SELECT t.*,
            da.full_name AS assigned_to_name,
            dc.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN directors da ON t.assigned_to = da.id
     JOIN directors dc ON t.created_by = dc.id
     WHERE t.status IN ('pending', 'in_progress')
     ORDER BY
       CASE t.priority
         WHEN 'high' THEN 1
         WHEN 'medium' THEN 2
         WHEN 'low' THEN 3
       END,
       t.created_at DESC`
  );
  return result.rows;
}

export async function getTaskById(taskId: string): Promise<Task | null> {
  const result = await pool.query<Task>(
    'SELECT * FROM tasks WHERE id = $1',
    [taskId]
  );
  return result.rows[0] ?? null;
}

export async function createTask(data: CreateTaskData): Promise<Task> {
  return withTransaction(async (client) => {
    const result = await client.query<Task>(
      `INSERT INTO tasks (title, description, priority, assigned_to, created_by, due_date)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [data.title, data.description, data.priority, data.assigned_to, data.created_by, data.due_date]
    );
    const task = result.rows[0];

    await client.query(
      `INSERT INTO task_updates (task_id, updated_by, update_type, new_status, comment)
       VALUES ($1, $2, 'created', 'pending', $3)`,
      [task.id, data.created_by, `Tarea creada: ${data.title}`]
    );

    return task;
  });
}

export async function updateTask(
  taskId: string,
  changes: UpdateTaskData,
  updatedBy: string,
  rawTranscript?: string
): Promise<Task | null> {
  const existing = await getTaskById(taskId);
  if (!existing) return null;

  return withTransaction(async (client) => {
    const setClauses: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    if (changes.title !== undefined) {
      setClauses.push(`title = $${paramIndex++}`);
      values.push(changes.title);
    }
    if (changes.description !== undefined) {
      setClauses.push(`description = $${paramIndex++}`);
      values.push(changes.description);
    }
    if (changes.status !== undefined) {
      setClauses.push(`status = $${paramIndex++}`);
      values.push(changes.status);
    }
    if (changes.priority !== undefined) {
      setClauses.push(`priority = $${paramIndex++}`);
      values.push(changes.priority);
    }
    if (changes.assigned_to !== undefined) {
      setClauses.push(`assigned_to = $${paramIndex++}`);
      values.push(changes.assigned_to);
    }
    if (changes.due_date !== undefined) {
      setClauses.push(`due_date = $${paramIndex++}`);
      values.push(changes.due_date);
    }

    if (setClauses.length === 0) return existing;

    values.push(taskId);
    const result = await client.query<Task>(
      `UPDATE tasks SET ${setClauses.join(', ')} WHERE id = $${paramIndex} RETURNING *`,
      values
    );
    const updated = result.rows[0];

    const updateType = changes.status !== undefined ? 'status_change' : 'edited';
    await client.query(
      `INSERT INTO task_updates (task_id, updated_by, update_type, previous_status, new_status, raw_transcript)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        taskId,
        updatedBy,
        updateType,
        existing.status,
        changes.status ?? existing.status,
        rawTranscript ?? null,
      ]
    );

    return updated;
  });
}

export async function completeTask(
  taskId: string,
  comment: string | null,
  updatedBy: string,
  rawTranscript?: string
): Promise<Task | null> {
  const existing = await getTaskById(taskId);
  if (!existing) return null;

  return withTransaction(async (client) => {
    const result = await client.query<Task>(
      `UPDATE tasks SET status = 'done' WHERE id = $1 RETURNING *`,
      [taskId]
    );
    const updated = result.rows[0];

    await client.query(
      `INSERT INTO task_updates (task_id, updated_by, update_type, previous_status, new_status, comment, raw_transcript)
       VALUES ($1, $2, 'status_change', $3, 'done', $4, $5)`,
      [taskId, updatedBy, existing.status, comment, rawTranscript ?? null]
    );

    return updated;
  });
}

export async function getTasksCompletedSince(date: Date): Promise<TaskWithDirector[]> {
  const result = await pool.query<TaskWithDirector>(
    `SELECT t.*,
            da.full_name AS assigned_to_name,
            dc.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN directors da ON t.assigned_to = da.id
     JOIN directors dc ON t.created_by = dc.id
     WHERE t.status = 'done'
       AND t.updated_at >= $1
     ORDER BY t.updated_at DESC`,
    [date]
  );
  return result.rows;
}

export async function getAllTasksGroupedByStatus(): Promise<{
  completed: TaskWithDirector[];
  inProgress: TaskWithDirector[];
  pending: TaskWithDirector[];
}> {
  const allTasks = await pool.query<TaskWithDirector>(
    `SELECT t.*,
            da.full_name AS assigned_to_name,
            dc.full_name AS created_by_name
     FROM tasks t
     LEFT JOIN directors da ON t.assigned_to = da.id
     JOIN directors dc ON t.created_by = dc.id
     ORDER BY t.updated_at DESC`
  );

  const now = new Date();
  const lastMonday = new Date(now);
  lastMonday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  lastMonday.setHours(0, 0, 0, 0);

  return {
    completed: allTasks.rows.filter(
      (t) => t.status === 'done' && new Date(t.updated_at) >= lastMonday
    ),
    inProgress: allTasks.rows.filter((t) => t.status === 'in_progress'),
    pending: allTasks.rows.filter((t) => t.status === 'pending'),
  };
}

// ─── Fuzzy task matching ───

export async function findTaskByFuzzyTitle(
  searchText: string,
  directorId?: string
): Promise<TaskWithDirector | null> {
  const baseQuery = `
    SELECT t.*,
           da.full_name AS assigned_to_name,
           dc.full_name AS created_by_name
    FROM tasks t
    LEFT JOIN directors da ON t.assigned_to = da.id
    JOIN directors dc ON t.created_by = dc.id
    WHERE t.status IN ('pending', 'in_progress')
      AND (
        LOWER(t.title) LIKE LOWER($1)
        OR LOWER(t.description) LIKE LOWER($1)
      )`;

  const params: unknown[] = [`%${searchText}%`];

  if (directorId) {
    const result = await pool.query<TaskWithDirector>(
      `${baseQuery} AND (t.assigned_to = $2 OR t.created_by = $2) LIMIT 1`,
      [...params, directorId]
    );
    if (result.rows[0]) return result.rows[0];
  }

  const result = await pool.query<TaskWithDirector>(
    `${baseQuery} LIMIT 1`,
    params
  );
  return result.rows[0] ?? null;
}

export async function closePool(): Promise<void> {
  await pool.end();
}
