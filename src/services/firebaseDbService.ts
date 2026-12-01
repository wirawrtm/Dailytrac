import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, isTransientOfflineError, OperationType } from '../firebase';
import {
  DepartmentItem,
  EventCategory,
  EventColorTheme,
  RecurringTaskTemplate,
  Subtask,
  TaskEvent,
  UserProfile,
  WorkOutline,
} from '../types';
import {
  CURRENT_USER,
  DEFAULT_DEPARTMENTS,
  MALE_AVATAR_URL,
  getEventOutline,
} from '../data/initialData';
import { formatDateToISO } from '../utils/dateUtils';

export const PERMANENT_WORKSPACE_ID = 'primary';

const VALID_OUTLINES: WorkOutline[] = ['Work', 'Improvement', 'Buy'];
const VALID_CATEGORIES: EventCategory[] = [
  'meetings',
  'due_dates',
  'milestones',
  'deadlines',
  'personal',
  'birthdays',
];
const VALID_COLOR_THEMES: EventColorTheme[] = [
  'purple',
  'indigo',
  'cyan',
  'peach',
  'pink',
  'emerald',
];
const VALID_STATUSES: TaskEvent['status'][] = [
  'pending',
  'in_progress',
  'completed',
  'cancelled',
];

export const TASK_FIELD_LIMITS = {
  TITLE_MAX: 300,
  DEPARTMENT_MAX: 120,
  DESCRIPTION_MAX: 2000,
  LOCATION_MAX: 300,
  MEETING_LINK_MAX: 500,
  SUBTASKS_MAX: 50,
} as const;

export function deduplicateTasks(tasks: TaskEvent[]): TaskEvent[] {
  const result: TaskEvent[] = [];
  const usedIds = new Set<string>();
  const indexBySignature = new Map<string, number>();

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const baseId = String(task.id || '').trim() || `task_${Date.now()}_${i}`;
    const signature = [
      baseId,
      (task.title || '').trim().toLowerCase(),
      (task.date || '').trim(),
      (task.department || task.subtitle || '').trim().toLowerCase(),
    ].join('|');

    const existingSigIndex = indexBySignature.get(signature);
    if (existingSigIndex !== undefined) {
      result[existingSigIndex] = { ...task, id: result[existingSigIndex].id };
      continue;
    }

    let uniqueId = baseId;
    if (usedIds.has(uniqueId)) {
      let suffix = 2;
      while (usedIds.has(`${baseId}-${suffix}`)) {
        suffix++;
      }
      uniqueId = `${baseId}-${suffix}`;
    }

    usedIds.add(uniqueId);
    indexBySignature.set(signature, result.length);
    result.push(uniqueId === task.id ? task : { ...task, id: uniqueId });
  }

  return result;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}-${Date.now()}`;
}

function normalizeDateStr(raw: string | undefined, fallbackToToday = true): string {
  const trimmed = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  return fallbackToToday ? formatDateToISO(new Date()) : '';
}

function normalizeOutline(raw: unknown, ev?: TaskEvent, departments?: DepartmentItem[]): WorkOutline {
  if (raw === 'Work' || raw === 'Improvement' || raw === 'Buy') return raw;
  if (ev) return getEventOutline(ev, departments);
  return 'Work';
}

function normalizeSubtasks(raw?: Subtask[]): Subtask[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, TASK_FIELD_LIMITS.SUBTASKS_MAX).map((st, idx) => ({
    id: sanitizeFirestoreId(st.id || `sub-${idx}`, 'sub'),
    title: String(st.title || 'Subtask').trim().slice(0, 300) || 'Subtask',
    completed: Boolean(st.completed),
  }));
}

function buildTaskPayload(
  task: TaskEvent,
  departments: DepartmentItem[],
  isCreate: boolean
): Record<string, any> {
  const safeId = sanitizeFirestoreId(task.id, 'evt');
  const safeOutline = normalizeOutline(task.outline, task, departments);
  const safeCategory: EventCategory = VALID_CATEGORIES.includes(task.category)
    ? task.category
    : 'meetings';
  const safeColor: EventColorTheme = VALID_COLOR_THEMES.includes(task.colorTheme)
    ? task.colorTheme
    : safeOutline === 'Improvement'
    ? 'purple'
    : safeOutline === 'Buy'
    ? 'peach'
    : 'cyan';
  const safeStatus: TaskEvent['status'] = VALID_STATUSES.includes(task.status)
    ? task.status
    : 'pending';

  const startHourNum =
    typeof task.startHour === 'number' && Number.isFinite(task.startHour)
      ? Math.max(0, Math.min(24, task.startHour))
      : 9;
  const durationNum =
    typeof task.durationHours === 'number' && Number.isFinite(task.durationHours) && task.durationHours > 0
      ? Math.min(24, task.durationHours)
      : 1;

  const deptStr =
    String(task.department || task.subtitle || 'Operations')
      .trim()
      .slice(0, TASK_FIELD_LIMITS.DEPARTMENT_MAX) || 'Operations';

  const payload: Record<string, any> = {
    id: safeId,
    workspaceId: PERMANENT_WORKSPACE_ID,
    title:
      String(task.title || 'Tugas Tanpa Judul')
        .trim()
        .slice(0, TASK_FIELD_LIMITS.TITLE_MAX) || 'Tugas Tanpa Judul',
    outline: safeOutline,
    department: deptStr,
    date: normalizeDateStr(task.date, true),
    status: safeStatus,
    category: safeCategory,
    colorTheme: safeColor,
    startHour: startHourNum,
    durationHours: durationNum,
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }

  if (task.subtitle && task.subtitle.trim()) {
    payload.subtitle = task.subtitle.trim().slice(0, 120);
  }
  if (task.description && task.description.trim()) {
    payload.description = task.description.trim().slice(0, TASK_FIELD_LIMITS.DESCRIPTION_MAX);
  }
  const normalizedDueDate = normalizeDateStr(task.dueDate, false);
  if (normalizedDueDate) {
    payload.dueDate = normalizedDueDate;
  } else if (!isCreate) {
    payload.dueDate = '';
  }
  if (task.startTime && task.startTime.trim()) {
    payload.startTime = task.startTime.trim().slice(0, 20);
  }
  if (task.endTime && task.endTime.trim()) {
    payload.endTime = task.endTime.trim().slice(0, 20);
  }
  if (task.location && task.location.trim()) {
    payload.location = task.location.trim().slice(0, TASK_FIELD_LIMITS.LOCATION_MAX);
  }
  if (task.meetingLink && task.meetingLink.trim()) {
    payload.meetingLink = task.meetingLink.trim().slice(0, TASK_FIELD_LIMITS.MEETING_LINK_MAX);
  }
  const cleanSubtasks = normalizeSubtasks(task.subtasks);
  if (cleanSubtasks && cleanSubtasks.length > 0) {
    payload.subtasks = cleanSubtasks;
  } else if (!isCreate && task.subtasks) {
    payload.subtasks = [];
  }

  return payload;
}

function buildDepartmentPayload(
  dept: DepartmentItem,
  isCreate: boolean
): Record<string, any> {
  const safeId = sanitizeFirestoreId(dept.id || dept.name, 'dept');
  const safeOutline: WorkOutline = VALID_OUTLINES.includes(dept.outline)
    ? dept.outline
    : 'Work';
  const safeColor: EventColorTheme = VALID_COLOR_THEMES.includes(dept.colorTheme as EventColorTheme)
    ? (dept.colorTheme as EventColorTheme)
    : 'cyan';

  const payload: Record<string, any> = {
    id: safeId,
    workspaceId: PERMANENT_WORKSPACE_ID,
    name: String(dept.name || safeId).trim().slice(0, 120) || safeId,
    outline: safeOutline,
    colorTheme: safeColor,
    dotColor: String(dept.dotColor || 'bg-teal-500').trim().slice(0, 40) || 'bg-teal-500',
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }

  return payload;
}

let workspaceSeedAttempted = false;
let departmentsSeedAttempted = false;
let ensureWorkspaceInFlight: Promise<void> | null = null;

function isPermissionDeniedError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

async function runEnsurePermanentWorkspace(): Promise<void> {
  const wsPath = `workspaces/${PERMANENT_WORKSPACE_ID}`;
  const deptsPath = `workspaces/${PERMANENT_WORKSPACE_ID}/departments`;
  const wsRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID);

  try {
    const snap = await getDocFromServer(wsRef);
    if (!snap.exists()) {
      const workspacePayload = {
        id: PERMANENT_WORKSPACE_ID,
        name: CURRENT_USER.name.slice(0, 100),
        avatar: (CURRENT_USER.avatar || MALE_AVATAR_URL).slice(0, 10000),
        timezone: CURRENT_USER.timezone.slice(0, 60),
        role: (CURRENT_USER.role || 'Product Lead').slice(0, 60),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(wsRef, workspacePayload);
      } catch (createErr) {
        if (isPermissionDeniedError(createErr)) {
          // Another tab or concurrent call may have just created workspaces/primary
          const verifySnap = await getDocFromServer(wsRef).catch(() => null);
          if (!verifySnap?.exists()) {
            throw createErr;
          }
        } else {
          throw createErr;
        }
      }
    }
  } catch (error) {
    if (isTransientOfflineError(error)) {
      console.warn('Firestore sementara offline saat memuat workspace, menunggu sinkronisasi otomatis...', error);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }

  try {
    const deptsCol = collection(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments');
    const deptQuery = query(deptsCol, where('workspaceId', '==', PERMANENT_WORKSPACE_ID));
    const deptSnap = await getDocsFromServer(deptQuery);

    if (deptSnap.empty && DEFAULT_DEPARTMENTS.length > 0) {
      const batch = writeBatch(db);
      const seenDeptIds = new Set<string>();
      for (const dept of DEFAULT_DEPARTMENTS) {
        const deptId = sanitizeFirestoreId(dept.id || dept.name, 'dept');
        if (seenDeptIds.has(deptId)) continue;
        seenDeptIds.add(deptId);
        const ref = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments', deptId);
        batch.set(ref, buildDepartmentPayload({ ...dept, id: deptId }, true));
      }
      try {
        await batch.commit();
      } catch (seedErr) {
        if (isPermissionDeniedError(seedErr)) {
          // Another tab or concurrent call may have just seeded the default departments
          const verifyDepts = await getDocsFromServer(deptQuery).catch(() => null);
          if (!verifyDepts || verifyDepts.empty) {
            throw seedErr;
          }
        } else {
          throw seedErr;
        }
      }
    }
  } catch (error) {
    if (isTransientOfflineError(error)) {
      console.warn('Firestore sementara offline saat memuat departemen, menunggu sinkronisasi otomatis...', error);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, deptsPath);
  }
}

export async function ensurePermanentWorkspace(): Promise<void> {
  if (!ensureWorkspaceInFlight) {
    ensureWorkspaceInFlight = runEnsurePermanentWorkspace().finally(() => {
      ensureWorkspaceInFlight = null;
    });
  }
  return ensureWorkspaceInFlight;
}

export function subscribeWorkspaceProfile(
  fallbackUser: UserProfile,
  onData: (profile: UserProfile) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}`;
  const wsRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID);

  return onSnapshot(
    wsRef,
    (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        onData({
          name: String(data.name || fallbackUser.name),
          email: fallbackUser.email,
          avatar: String(data.avatar || fallbackUser.avatar || MALE_AVATAR_URL),
          timezone: String(data.timezone || fallbackUser.timezone || 'GMT+07'),
          role: String(data.role || fallbackUser.role || 'Product Lead'),
        });
      } else if (!snapshot.metadata.fromCache && !workspaceSeedAttempted) {
        workspaceSeedAttempted = true;
        ensurePermanentWorkspace().catch((err) => {
          if (onError) {
            onError(err instanceof Error ? err : new Error(String(err)));
          }
        });
      }
    },
    (error) => {
      if (isTransientOfflineError(error)) {
        console.warn('Firestore sementara offline saat sinkronisasi profil workspace.', error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (formattedErr) {
        if (onError) {
          onError(formattedErr instanceof Error ? formattedErr : new Error(String(formattedErr)));
        } else {
          throw formattedErr;
        }
      }
    }
  );
}

export function subscribeTasks(
  onData: (tasks: TaskEvent[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks`;
  const q = query(
    collection(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks'),
    where('workspaceId', '==', PERMANENT_WORKSPACE_ID)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: TaskEvent[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          title: String(data.title || 'Tugas Tanpa Judul'),
          outline: VALID_OUTLINES.includes(data.outline) ? data.outline : 'Work',
          department: String(data.department || 'Operations'),
          subtitle: data.subtitle ? String(data.subtitle) : String(data.department || 'Operations'),
          description: data.description ? String(data.description) : undefined,
          date: normalizeDateStr(data.date, true),
          dueDate: data.dueDate ? String(data.dueDate) : undefined,
          startTime: data.startTime ? String(data.startTime) : '09:00 AM',
          endTime: data.endTime ? String(data.endTime) : '10:00 AM',
          startHour: typeof data.startHour === 'number' ? data.startHour : 9,
          durationHours: typeof data.durationHours === 'number' ? data.durationHours : 1,
          category: VALID_CATEGORIES.includes(data.category) ? data.category : 'meetings',
          colorTheme: VALID_COLOR_THEMES.includes(data.colorTheme) ? data.colorTheme : 'cyan',
          status: VALID_STATUSES.includes(data.status) ? data.status : 'pending',
          location: data.location ? String(data.location) : undefined,
          meetingLink: data.meetingLink ? String(data.meetingLink) : undefined,
          subtasks: Array.isArray(data.subtasks) ? data.subtasks : undefined,
        };
      });
      onData(deduplicateTasks(list));
    },
    (error) => {
      if (isTransientOfflineError(error)) {
        console.warn('Firestore sementara offline saat sinkronisasi tugas.', error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (formattedErr) {
        if (onError) {
          onError(formattedErr instanceof Error ? formattedErr : new Error(String(formattedErr)));
        } else {
          throw formattedErr;
        }
      }
    }
  );
}

export function subscribeDepartments(
  onData: (departments: DepartmentItem[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/departments`;
  const q = query(
    collection(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments'),
    where('workspaceId', '==', PERMANENT_WORKSPACE_ID)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty && !snapshot.metadata.fromCache && !departmentsSeedAttempted) {
        departmentsSeedAttempted = true;
        ensurePermanentWorkspace().catch((err) => {
          if (onError) {
            onError(err instanceof Error ? err : new Error(String(err)));
          }
        });
      }
      const list: DepartmentItem[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          name: String(data.name || d.id),
          outline: VALID_OUTLINES.includes(data.outline) ? data.outline : 'Work',
          colorTheme: VALID_COLOR_THEMES.includes(data.colorTheme) ? data.colorTheme : 'cyan',
          dotColor: String(data.dotColor || 'bg-teal-500'),
        };
      });
      onData(list);
    },
    (error) => {
      if (isTransientOfflineError(error)) {
        console.warn('Firestore sementara offline saat sinkronisasi departemen.', error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (formattedErr) {
        if (onError) {
          onError(formattedErr instanceof Error ? formattedErr : new Error(String(formattedErr)));
        } else {
          throw formattedErr;
        }
      }
    }
  );
}

export async function updateWorkspaceProfileInFirestore(
  currentProfile: UserProfile,
  updates: Partial<UserProfile>
): Promise<void> {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}`;
  const wsRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID);

  const merged = {
    name: String(updates.name ?? currentProfile.name).trim().slice(0, 100) || 'Workspace',
    avatar: String(updates.avatar ?? currentProfile.avatar ?? MALE_AVATAR_URL).slice(0, 10000),
    timezone: String(updates.timezone ?? currentProfile.timezone).trim().slice(0, 60) || 'GMT+07',
    role: String(updates.role ?? currentProfile.role ?? 'Product Lead').trim().slice(0, 60) || 'Product Lead',
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDocFromServer(wsRef).catch(() => getDoc(wsRef));
    if (!snap.exists()) {
      await setDoc(wsRef, {
        ...merged,
        id: PERMANENT_WORKSPACE_ID,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(wsRef, merged);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveTaskToFirestore(
  task: TaskEvent,
  departments: DepartmentItem[],
  isExisting: boolean
): Promise<TaskEvent> {
  const safeId = sanitizeFirestoreId(task.id, 'evt');
  const normalizedTask: TaskEvent = { ...task, id: safeId };
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks/${safeId}`;
  const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeId);

  try {
    if (isExisting) {
      const payload = buildTaskPayload(normalizedTask, departments, false);
      const updatePayload: Record<string, any> = { ...payload };
      delete updatePayload.id;
      delete updatePayload.workspaceId;
      delete updatePayload.createdAt;
      await updateDoc(taskRef, updatePayload);
    } else {
      const payload = buildTaskPayload(normalizedTask, departments, true);
      await setDoc(taskRef, payload);
    }
    return normalizedTask;
  } catch (error) {
    handleFirestoreError(error, isExisting ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateTaskStatusInFirestore(
  taskId: string,
  newStatus: TaskEvent['status']
): Promise<void> {
  const safeId = sanitizeFirestoreId(taskId, 'evt');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks/${safeId}`;
  const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeId);
  const safeStatus: TaskEvent['status'] = VALID_STATUSES.includes(newStatus)
    ? newStatus
    : 'pending';

  try {
    await updateDoc(taskRef, {
      status: safeStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTaskSubtasksInFirestore(
  taskId: string,
  subtasks: Subtask[]
): Promise<void> {
  const safeId = sanitizeFirestoreId(taskId, 'evt');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks/${safeId}`;
  const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeId);
  const cleanSubtasks = normalizeSubtasks(subtasks) || [];

  try {
    await updateDoc(taskRef, {
      subtasks: cleanSubtasks,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTaskFromFirestore(taskId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(taskId, 'evt');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks/${safeId}`;
  const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeId);

  try {
    await deleteDoc(taskRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveDepartmentToFirestore(
  dept: DepartmentItem
): Promise<DepartmentItem> {
  const safeId = sanitizeFirestoreId(dept.id || dept.name, 'dept');
  const normalizedDept: DepartmentItem = { ...dept, id: safeId };
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/departments/${safeId}`;
  const deptRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments', safeId);

  try {
    const existingSnap = await getDocFromServer(deptRef).catch(() => getDoc(deptRef));
    if (existingSnap.exists()) {
      const updatePayload = buildDepartmentPayload(normalizedDept, false);
      delete updatePayload.id;
      delete updatePayload.workspaceId;
      delete updatePayload.createdAt;
      await updateDoc(deptRef, updatePayload);
    } else {
      await setDoc(deptRef, buildDepartmentPayload(normalizedDept, true));
    }
    return normalizedDept;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateDepartmentAndTasksInFirestore(
  updatedDept: DepartmentItem,
  oldDeptName: string,
  relatedTasks: TaskEvent[]
): Promise<void> {
  const savedDept = await saveDepartmentToFirestore(updatedDept);
  const activeRelatedTasks = relatedTasks.filter((t) => t.status !== 'cancelled');
  if (activeRelatedTasks.length === 0) return;

  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks`;
  const CHUNK_SIZE = 400;

  try {
    for (let i = 0; i < activeRelatedTasks.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const task of activeRelatedTasks.slice(i, i + CHUNK_SIZE)) {
        const safeTaskId = sanitizeFirestoreId(task.id, 'evt');
        const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeTaskId);
        batch.update(taskRef, {
          department: savedDept.name,
          subtitle: savedDept.name,
          outline: savedDept.outline,
          colorTheme: savedDept.colorTheme,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path} (${oldDeptName} -> ${savedDept.name})`);
  }
}

export async function deleteDepartmentAndTasksFromFirestore(
  deptId: string,
  deptName: string,
  relatedTaskIds: string[]
): Promise<void> {
  const safeDeptId = sanitizeFirestoreId(deptId || deptName, 'dept');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/departments/${safeDeptId}`;

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments', safeDeptId));
    for (const tid of relatedTaskIds) {
      const safeTaskId = sanitizeFirestoreId(tid, 'evt');
      batch.delete(doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', safeTaskId));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function resetWorkspaceDataInFirestore(
  taskIds: string[],
  existingDeptIds: string[]
): Promise<void> {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}`;
  try {
    const CHUNK_SIZE = 400;
    const deleteRefs = [
      ...taskIds.map((id) =>
        doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', sanitizeFirestoreId(id, 'evt'))
      ),
      ...existingDeptIds.map((id) =>
        doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments', sanitizeFirestoreId(id, 'dept'))
      ),
    ];

    for (let i = 0; i < deleteRefs.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const ref of deleteRefs.slice(i, i + CHUNK_SIZE)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    const seedBatch = writeBatch(db);
    for (const dept of DEFAULT_DEPARTMENTS) {
      const safeId = sanitizeFirestoreId(dept.id || dept.name, 'dept');
      seedBatch.set(
        doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'departments', safeId),
        buildDepartmentPayload({ ...dept, id: safeId }, true)
      );
    }
    await seedBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function buildRecurringTaskDateISO(yearMonth: string, dayOfMonth: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIndex = match ? Number(match[2]) - 1 : now.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const safeDay = Math.max(1, Math.min(daysInMonth, Math.round(Number(dayOfMonth) || 1)));
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function buildRecurringTaskEndDateISO(
  yearMonth: string,
  dayOfMonth: number,
  endDayOfMonth?: number
): string | undefined {
  if (!endDayOfMonth || endDayOfMonth === dayOfMonth) return undefined;
  const safeStart = Math.max(1, Math.min(31, Math.round(Number(dayOfMonth) || 1)));
  const safeEnd = Math.max(1, Math.min(31, Math.round(Number(endDayOfMonth) || 1)));
  if (safeEnd === safeStart) return undefined;

  if (safeEnd > safeStart) {
    return buildRecurringTaskDateISO(yearMonth, safeEnd);
  }

  // Wrap into next month if endDay < startDay (e.g., tgl 28 -> tgl 3)
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIndex = match ? Number(match[2]) - 1 : now.getMonth();
  const nextDate = new Date(year, monthIndex + 1, 1);
  const nextYm = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`;
  return buildRecurringTaskDateISO(nextYm, safeEnd);
}

export function buildRecurringDeterministicTaskId(recurringId: string, yearMonth: string): string {
  const safeRecId = sanitizeFirestoreId(recurringId, 'rec');
  const safeYm = sanitizeFirestoreId(yearMonth, 'ym');
  return sanitizeFirestoreId(`rec-${safeRecId}-${safeYm}`, 'rec');
}

const RECURRING_TASK_ID_PATTERN = /^(rec-.+)-(\d{4}-\d{2})$/;

export function expandRecurringTasksForMonths(
  templates: RecurringTaskTemplate[],
  existingEvents: TaskEvent[],
  yearMonths: string[],
  dismissedIds?: Set<string>
): TaskEvent[] {
  const uniqueMonths = Array.from(
    new Set(yearMonths.filter((ym) => /^\d{4}-\d{2}$/.test(ym)))
  );

  // Map template prefixes (`rec-<safeRecId>`) and deterministic IDs back to templates across all months
  const templateByPrefix = new Map<string, RecurringTaskTemplate>();
  const templateByDeterministicId = new Map<string, RecurringTaskTemplate>();
  for (const tmpl of templates) {
    const safeRecId = sanitizeFirestoreId(tmpl.id, 'rec');
    templateByPrefix.set(`rec-${safeRecId}`, tmpl);
    for (const ym of uniqueMonths) {
      templateByDeterministicId.set(
        buildRecurringDeterministicTaskId(tmpl.id, ym),
        tmpl
      );
    }
  }

  const existingIdSet = new Set<string>();
  const annotatedExisting = existingEvents.map((ev) => {
    existingIdSet.add(ev.id);
    const idMatch = RECURRING_TASK_ID_PATTERN.exec(ev.id);
    const matchedTmpl =
      templateByDeterministicId.get(ev.id) ||
      (idMatch ? templateByPrefix.get(idMatch[1]) : undefined);
    if (matchedTmpl) {
      return {
        ...ev,
        isRecurring: true,
        recurringTemplateId: matchedTmpl.id,
      };
    }
    if (ev.id.startsWith('rec-')) {
      return { ...ev, isRecurring: true };
    }
    return ev;
  });

  if (templates.length === 0 || uniqueMonths.length === 0) {
    return annotatedExisting;
  }

  const projected: TaskEvent[] = [];
  for (const ym of uniqueMonths) {
    for (const tmpl of templates) {
      if (!tmpl.isActive) continue;
      const taskId = buildRecurringDeterministicTaskId(tmpl.id, ym);
      if (existingIdSet.has(taskId) || dismissedIds?.has(taskId)) continue;

      const scheduledDate = buildRecurringTaskDateISO(ym, tmpl.dayOfMonth);
      const scheduledDueDate = buildRecurringTaskEndDateISO(
        ym,
        tmpl.dayOfMonth,
        tmpl.endDayOfMonth
      );
      const rangeText =
        tmpl.endDayOfMonth && tmpl.endDayOfMonth !== tmpl.dayOfMonth
          ? `tanggal ${tmpl.dayOfMonth} - ${tmpl.endDayOfMonth}`
          : `tanggal ${tmpl.dayOfMonth}`;

      projected.push({
        id: taskId,
        title: tmpl.title,
        outline: tmpl.outline,
        department: tmpl.department,
        subtitle: tmpl.department,
        description: tmpl.description
          ? `${tmpl.description}\n\n[Task Rutin Setiap ${rangeText}]`
          : `Task rutin bulanan setiap ${rangeText}.`,
        date: scheduledDate,
        dueDate: scheduledDueDate,
        startTime: tmpl.startTime,
        endTime: tmpl.endTime,
        startHour: tmpl.startHour,
        durationHours: tmpl.durationHours,
        category: 'meetings',
        colorTheme: tmpl.colorTheme,
        attendees: [],
        status: 'pending',
        isRecurring: true,
        recurringTemplateId: tmpl.id,
      });
    }
  }

  if (projected.length === 0) return annotatedExisting;
  return deduplicateTasks([...annotatedExisting, ...projected]);
}

export function collapseRecurringTasksForBoard(
  templates: RecurringTaskTemplate[],
  existingEvents: TaskEvent[],
  currentYearMonth: string,
  dismissedIds?: Set<string>
): TaskEvent[] {
  const expanded = expandRecurringTasksForMonths(
    templates,
    existingEvents,
    [currentYearMonth],
    dismissedIds
  );

  const getRecurringGroupKey = (ev: TaskEvent): string | null => {
    if (ev.recurringTemplateId) return `tmpl:${ev.recurringTemplateId}`;
    const idMatch = RECURRING_TASK_ID_PATTERN.exec(ev.id);
    if (idMatch) return `prefix:${idMatch[1]}`;
    return null;
  };

  const getEventYearMonth = (ev: TaskEvent): string => {
    const idMatch = RECURRING_TASK_ID_PATTERN.exec(ev.id);
    if (idMatch) return idMatch[2];
    return (ev.date || '').slice(0, 7);
  };

  // Show only one card per recurring task (preferring currentYearMonth, else latest date)
  const chosenByGroup = new Map<string, TaskEvent>();
  for (const ev of expanded) {
    const groupKey = getRecurringGroupKey(ev);
    if (!groupKey) continue;

    const currentChosen = chosenByGroup.get(groupKey);
    if (!currentChosen) {
      chosenByGroup.set(groupKey, ev);
      continue;
    }

    const evYm = getEventYearMonth(ev);
    const chosenYm = getEventYearMonth(currentChosen);
    const evIsCurrent = evYm === currentYearMonth;
    const chosenIsCurrent = chosenYm === currentYearMonth;

    if (evIsCurrent && !chosenIsCurrent) {
      chosenByGroup.set(groupKey, ev);
    } else if (evIsCurrent === chosenIsCurrent) {
      if ((ev.date || '') > (currentChosen.date || '')) {
        chosenByGroup.set(groupKey, ev);
      }
    }
  }

  const emittedGroups = new Set<string>();
  const result: TaskEvent[] = [];
  for (const ev of expanded) {
    const groupKey = getRecurringGroupKey(ev);
    if (!groupKey) {
      result.push(ev);
      continue;
    }
    if (emittedGroups.has(groupKey)) continue;
    const chosen = chosenByGroup.get(groupKey);
    if (chosen) {
      emittedGroups.add(groupKey);
      result.push(chosen);
    }
  }

  return result;
}

function buildRecurringTaskPayload(
  template: RecurringTaskTemplate,
  departments: DepartmentItem[],
  isCreate: boolean
): Record<string, any> {
  const safeId = sanitizeFirestoreId(template.id, 'rec');
  const safeOutline: WorkOutline = VALID_OUTLINES.includes(template.outline)
    ? template.outline
    : 'Work';
  const matchedDept = departments.find(
    (d) => d.name.toLowerCase() === String(template.department || '').trim().toLowerCase()
  );
  const safeColor: EventColorTheme = VALID_COLOR_THEMES.includes(template.colorTheme)
    ? template.colorTheme
    : matchedDept?.colorTheme ||
      (safeOutline === 'Improvement' ? 'purple' : safeOutline === 'Buy' ? 'peach' : 'cyan');

  const safeDay = Math.max(1, Math.min(31, Math.round(Number(template.dayOfMonth) || 1)));
  const rawEndDay =
    typeof template.endDayOfMonth === 'number' && Number.isFinite(template.endDayOfMonth)
      ? Math.max(1, Math.min(31, Math.round(template.endDayOfMonth)))
      : undefined;
  const safeEndDay = rawEndDay && rawEndDay !== safeDay ? rawEndDay : undefined;

  const startHourNum =
    typeof template.startHour === 'number' && Number.isFinite(template.startHour)
      ? Math.max(0, Math.min(24, template.startHour))
      : 9;
  const durationNum =
    typeof template.durationHours === 'number' &&
    Number.isFinite(template.durationHours) &&
    template.durationHours > 0
      ? Math.min(24, template.durationHours)
      : 1;

  const payload: Record<string, any> = {
    id: safeId,
    workspaceId: PERMANENT_WORKSPACE_ID,
    title:
      String(template.title || 'Task Rutin Bulanan')
        .trim()
        .slice(0, TASK_FIELD_LIMITS.TITLE_MAX) || 'Task Rutin Bulanan',
    outline: safeOutline,
    department:
      String(template.department || 'Operations')
        .trim()
        .slice(0, TASK_FIELD_LIMITS.DEPARTMENT_MAX) || 'Operations',
    dayOfMonth: safeDay,
    startTime: String(template.startTime || '09:00').trim().slice(0, 20) || '09:00',
    endTime: String(template.endTime || '10:00').trim().slice(0, 20) || '10:00',
    startHour: startHourNum,
    durationHours: durationNum,
    colorTheme: safeColor,
    isActive: Boolean(template.isActive),
    updatedAt: serverTimestamp(),
  };

  if (safeEndDay !== undefined) {
    payload.endDayOfMonth = safeEndDay;
  } else if (!isCreate) {
    payload.endDayOfMonth = deleteField();
  }

  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }

  if (template.description && template.description.trim()) {
    payload.description = template.description.trim().slice(0, TASK_FIELD_LIMITS.DESCRIPTION_MAX);
  } else if (!isCreate) {
    payload.description = '';
  }

  if (template.lastGeneratedMonth && /^\d{4}-\d{2}$/.test(template.lastGeneratedMonth.trim())) {
    payload.lastGeneratedMonth = template.lastGeneratedMonth.trim();
  } else if (!isCreate) {
    payload.lastGeneratedMonth = '';
  }

  return payload;
}

export function subscribeRecurringTasks(
  onData: (templates: RecurringTaskTemplate[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/recurring_tasks`;
  const q = query(
    collection(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'recurring_tasks'),
    where('workspaceId', '==', PERMANENT_WORKSPACE_ID)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: RecurringTaskTemplate[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const dayOfMonth =
            typeof data.dayOfMonth === 'number'
              ? Math.max(1, Math.min(31, Math.round(data.dayOfMonth)))
              : 1;
          const endDayOfMonth =
            typeof data.endDayOfMonth === 'number'
              ? Math.max(1, Math.min(31, Math.round(data.endDayOfMonth)))
              : undefined;
          return {
            id: String(data.id || d.id),
            title: String(data.title || 'Task Rutin Bulanan'),
            outline: VALID_OUTLINES.includes(data.outline) ? data.outline : 'Work',
            department: String(data.department || 'Operations'),
            description: data.description ? String(data.description) : undefined,
            dayOfMonth,
            endDayOfMonth:
              endDayOfMonth && endDayOfMonth !== dayOfMonth ? endDayOfMonth : undefined,
            startTime: String(data.startTime || '09:00'),
            endTime: String(data.endTime || '10:00'),
            startHour: typeof data.startHour === 'number' ? data.startHour : 9,
            durationHours: typeof data.durationHours === 'number' ? data.durationHours : 1,
            colorTheme: VALID_COLOR_THEMES.includes(data.colorTheme) ? data.colorTheme : 'cyan',
            isActive: Boolean(data.isActive),
            lastGeneratedMonth: data.lastGeneratedMonth ? String(data.lastGeneratedMonth) : undefined,
          };
        })
        .sort((a, b) => a.dayOfMonth - b.dayOfMonth || a.title.localeCompare(b.title));
      onData(list);
    },
    (error) => {
      if (isTransientOfflineError(error)) {
        console.warn('Firestore sementara offline saat sinkronisasi task rutin.', error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (formattedErr) {
        if (onError) {
          onError(formattedErr instanceof Error ? formattedErr : new Error(String(formattedErr)));
        } else {
          throw formattedErr;
        }
      }
    }
  );
}

export async function saveRecurringTaskToFirestore(
  template: RecurringTaskTemplate,
  departments: DepartmentItem[],
  isExisting: boolean
): Promise<RecurringTaskTemplate> {
  await ensurePermanentWorkspace();
  const safeId = sanitizeFirestoreId(template.id, 'rec');
  const normalizedTemplate: RecurringTaskTemplate = { ...template, id: safeId };
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/recurring_tasks/${safeId}`;
  const recRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'recurring_tasks', safeId);

  try {
    if (isExisting) {
      const payload = buildRecurringTaskPayload(normalizedTemplate, departments, false);
      const updatePayload: Record<string, any> = { ...payload };
      delete updatePayload.id;
      delete updatePayload.workspaceId;
      delete updatePayload.createdAt;
      await updateDoc(recRef, updatePayload);
    } else {
      const payload = buildRecurringTaskPayload(normalizedTemplate, departments, true);
      await setDoc(recRef, payload);
    }
    return normalizedTemplate;
  } catch (error) {
    handleFirestoreError(error, isExisting ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function toggleRecurringTaskActiveInFirestore(
  recurringId: string,
  isActive: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreId(recurringId, 'rec');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/recurring_tasks/${safeId}`;
  const recRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'recurring_tasks', safeId);

  try {
    await updateDoc(recRef, {
      isActive: Boolean(isActive),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteRecurringTaskFromFirestore(recurringId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(recurringId, 'rec');
  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/recurring_tasks/${safeId}`;
  const recRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'recurring_tasks', safeId);

  try {
    await deleteDoc(recRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncRecurringTasksForMonthInFirestore(
  templates: RecurringTaskTemplate[],
  existingEvents: TaskEvent[],
  departments: DepartmentItem[],
  targetYearMonth: string,
  options?: { includeInactiveIds?: string[]; updateExistingTasks?: boolean }
): Promise<TaskEvent[]> {
  if (!/^\d{4}-\d{2}$/.test(targetYearMonth)) return [];
  const includeInactiveSet = new Set(options?.includeInactiveIds || []);
  const candidates = templates.filter(
    (t) => t.isActive || includeInactiveSet.has(t.id)
  );
  if (candidates.length === 0) return [];

  await ensurePermanentWorkspace();
  const existingMap = new Map<string, TaskEvent>();
  existingEvents.forEach((e) => existingMap.set(e.id, e));
  const createdTasks: TaskEvent[] = [];
  const batch = writeBatch(db);
  let hasBatchWrites = false;

  for (const tmpl of candidates) {
    const taskId = buildRecurringDeterministicTaskId(tmpl.id, targetYearMonth);
    const taskRef = doc(db, 'workspaces', PERMANENT_WORKSPACE_ID, 'tasks', taskId);
    const scheduledDate = buildRecurringTaskDateISO(targetYearMonth, tmpl.dayOfMonth);
    const scheduledDueDate = buildRecurringTaskEndDateISO(
      targetYearMonth,
      tmpl.dayOfMonth,
      tmpl.endDayOfMonth
    );
    const rangeText =
      tmpl.endDayOfMonth && tmpl.endDayOfMonth !== tmpl.dayOfMonth
        ? `tanggal ${tmpl.dayOfMonth} - ${tmpl.endDayOfMonth}`
        : `tanggal ${tmpl.dayOfMonth}`;

    const existingEvent = existingMap.get(taskId);

    if (!existingEvent) {
      const serverSnap = await getDocFromServer(taskRef).catch(() => null);
      if (!serverSnap?.exists()) {
        const newTask: TaskEvent = {
          id: taskId,
          title: tmpl.title,
          outline: tmpl.outline,
          department: tmpl.department,
          subtitle: tmpl.department,
          description: tmpl.description
            ? `${tmpl.description}\n\n[Task Rutin Setiap ${rangeText}]`
            : `Task rutin bulanan setiap ${rangeText}.`,
          date: scheduledDate,
          dueDate: scheduledDueDate,
          startTime: tmpl.startTime,
          endTime: tmpl.endTime,
          startHour: tmpl.startHour,
          durationHours: tmpl.durationHours,
          category: 'meetings',
          colorTheme: tmpl.colorTheme,
          attendees: [],
          status: 'pending',
        };
        batch.set(taskRef, buildTaskPayload(newTask, departments, true));
        createdTasks.push(newTask);
        hasBatchWrites = true;
      }
    } else if (options?.updateExistingTasks && existingEvent.status !== 'cancelled') {
      const updatedTask: TaskEvent = {
        ...existingEvent,
        title: tmpl.title,
        outline: tmpl.outline,
        department: tmpl.department,
        subtitle: tmpl.department,
        date: scheduledDate,
        dueDate: scheduledDueDate,
        startTime: tmpl.startTime,
        endTime: tmpl.endTime,
        startHour: tmpl.startHour,
        durationHours: tmpl.durationHours,
        colorTheme: tmpl.colorTheme,
      };
      const updatePayload = buildTaskPayload(updatedTask, departments, false);
      delete updatePayload.id;
      delete updatePayload.workspaceId;
      delete updatePayload.createdAt;
      batch.update(taskRef, updatePayload);
      hasBatchWrites = true;
    }

    if (tmpl.lastGeneratedMonth !== targetYearMonth) {
      const recRef = doc(
        db,
        'workspaces',
        PERMANENT_WORKSPACE_ID,
        'recurring_tasks',
        sanitizeFirestoreId(tmpl.id, 'rec')
      );
      batch.update(recRef, {
        lastGeneratedMonth: targetYearMonth,
        updatedAt: serverTimestamp(),
      });
      hasBatchWrites = true;
    }
  }

  if (!hasBatchWrites) return [];

  const path = `workspaces/${PERMANENT_WORKSPACE_ID}/tasks`;
  try {
    await batch.commit();
    return createdTasks;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
