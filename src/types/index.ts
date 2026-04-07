// ─── Database Models ───

export interface Director {
  id: string;
  telegram_id: number;
  full_name: string;
  role: string;
  is_active: boolean;
  created_at: Date;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigned_to: string | null;
  created_by: string;
  due_date: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface TaskWithDirector extends Task {
  assigned_to_name: string | null;
  created_by_name: string;
}

export interface TaskUpdate {
  id: string;
  task_id: string;
  updated_by: string;
  update_type: UpdateType;
  previous_status: string | null;
  new_status: string | null;
  comment: string | null;
  raw_transcript: string | null;
  created_at: Date;
}

// ─── Enums ───

export type TaskStatus = 'pending' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';
export type UpdateType = 'created' | 'status_change' | 'edited' | 'comment';

// ─── AI Interpreter Types ───

export interface CreateTaskAction {
  type: 'create_task';
  title: string;
  description: string | null;
  priority: TaskPriority;
  assigned_to_name: string | null;
  due_date: string | null;
}

export interface UpdateTaskAction {
  type: 'update_task';
  task_id: string;
  changes: {
    title?: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    assigned_to_name?: string;
    due_date?: string | null;
  };
}

export interface CompleteTaskAction {
  type: 'complete_task';
  task_id: string;
  comment: string | null;
}

export interface ClarificationAction {
  type: 'clarification';
  question: string;
}

export interface ListTasksAction {
  type: 'list_tasks';
  director_name: string | null;
}

export type TaskAction =
  | CreateTaskAction
  | UpdateTaskAction
  | CompleteTaskAction
  | ClarificationAction
  | ListTasksAction;

export interface AIResponse {
  actions: TaskAction[];
  confirmation_message: string;
}

// ─── Service Types ───

export interface CreateTaskData {
  title: string;
  description: string | null;
  priority: TaskPriority;
  assigned_to: string | null;
  created_by: string;
  due_date: string | null;
}

export interface UpdateTaskData {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigned_to?: string | null;
  due_date?: string | null;
}
