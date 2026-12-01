import {
  createWorkspaceBudgetWindow,
  pruneWorkspaceBudgetWindow,
  WORKSPACE_BUDGET_STORAGE_KEY,
  type WorkspaceBudgetEvent,
  type WorkspaceBudgetWindow,
} from './budgets';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadWorkspaceBudgetWindow(
  workspaceId: string,
  nowMs: number = Date.now(),
  storage: StorageLike | null = getDefaultStorage(),
): WorkspaceBudgetWindow {
  if (!storage) return createWorkspaceBudgetWindow(workspaceId);
  try {
    const raw = storage.getItem(WORKSPACE_BUDGET_STORAGE_KEY);
    if (!raw) return createWorkspaceBudgetWindow(workspaceId);
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return createWorkspaceBudgetWindow(workspaceId);
    }
    const map = parsed as Record<string, unknown>;
    const rawEvents = map[workspaceId];
    if (!Array.isArray(rawEvents)) {
      return createWorkspaceBudgetWindow(workspaceId);
    }
    const validEvents: WorkspaceBudgetEvent[] = rawEvents.filter(
      (item): item is WorkspaceBudgetEvent =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as WorkspaceBudgetEvent).timestampMs === 'number' &&
        typeof (item as WorkspaceBudgetEvent).attempts === 'number' &&
        typeof (item as WorkspaceBudgetEvent).committedChanges === 'number' &&
        typeof (item as WorkspaceBudgetEvent).newObjects === 'number',
    );
    return pruneWorkspaceBudgetWindow(
      { workspaceId, events: validEvents },
      nowMs,
    );
  } catch {
    return createWorkspaceBudgetWindow(workspaceId);
  }
}

export function saveWorkspaceBudgetWindow(
  windowState: WorkspaceBudgetWindow,
  nowMs: number = Date.now(),
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  const pruned = pruneWorkspaceBudgetWindow(windowState, nowMs);
  try {
    const raw = storage.getItem(WORKSPACE_BUDGET_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const record: Record<string, WorkspaceBudgetEvent[]> =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, WorkspaceBudgetEvent[]>)
        : {};
    record[pruned.workspaceId] = pruned.events;
    storage.setItem(WORKSPACE_BUDGET_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}
