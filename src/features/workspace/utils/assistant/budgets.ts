export const MAX_TURN_TOOL_ATTEMPTS = 12;
export const MAX_TURN_COMMITTED_CHANGES = 10;
export const MAX_TURN_UI_TRANSITIONS = 3;
export const MAX_TURN_NEW_OBJECTS = 5;

export const MAX_WORKSPACE_WINDOW_ATTEMPTS = 30;
export const MAX_WORKSPACE_WINDOW_COMMITTED_CHANGES = 20;
export const MAX_WORKSPACE_WINDOW_NEW_OBJECTS = 10;
export const WORKSPACE_BUDGET_WINDOW_MS = 60_000;

export const WORKSPACE_BUDGET_STORAGE_KEY =
  'fetchx-assistant-workspace-budgets-v1';

export interface BudgetCost {
  attempts: number;
  committedChanges: number;
  uiTransitions: number;
  newObjects: number;
}

export interface TurnBudgetState {
  attemptsUsed: number;
  committedChangesUsed: number;
  committedChangesReserved: number;
  uiTransitionsUsed: number;
  uiTransitionsReserved: number;
  newObjectsUsed: number;
  newObjectsReserved: number;
}

export interface WorkspaceBudgetEvent {
  timestampMs: number;
  attempts: number;
  committedChanges: number;
  newObjects: number;
}

export interface WorkspaceBudgetWindow {
  workspaceId: string;
  events: WorkspaceBudgetEvent[];
}

export interface BudgetReservation {
  reservationId: string;
  cost: BudgetCost;
  status: 'reserved' | 'committed' | 'released';
}

export * from './budgetStorage';

export function createTurnBudgetState(): TurnBudgetState {
  return {
    attemptsUsed: 0,
    committedChangesUsed: 0,
    committedChangesReserved: 0,
    uiTransitionsUsed: 0,
    uiTransitionsReserved: 0,
    newObjectsUsed: 0,
    newObjectsReserved: 0,
  };
}

export function createWorkspaceBudgetWindow(
  workspaceId: string,
): WorkspaceBudgetWindow {
  return { workspaceId, events: [] };
}

export function pruneWorkspaceBudgetWindow(
  windowState: WorkspaceBudgetWindow,
  nowMs: number = Date.now(),
): WorkspaceBudgetWindow {
  const cutoff = nowMs - WORKSPACE_BUDGET_WINDOW_MS;
  return {
    workspaceId: windowState.workspaceId,
    events: windowState.events.filter((event) => event.timestampMs > cutoff),
  };
}

export function getWorkspaceWindowUsage(
  windowState: WorkspaceBudgetWindow,
  nowMs: number = Date.now(),
): { attempts: number; committedChanges: number; newObjects: number } {
  const pruned = pruneWorkspaceBudgetWindow(windowState, nowMs);
  let attempts = 0;
  let committedChanges = 0;
  let newObjects = 0;
  for (const event of pruned.events) {
    attempts += event.attempts;
    committedChanges += event.committedChanges;
    newObjects += event.newObjects;
  }
  return { attempts, committedChanges, newObjects };
}

export type ReserveBudgetResult =
  | {
      ok: true;
      turnState: TurnBudgetState;
      workspaceWindow: WorkspaceBudgetWindow;
      reservation: BudgetReservation;
    }
  | {
      ok: false;
      reason: string;
      turnState: TurnBudgetState;
      workspaceWindow: WorkspaceBudgetWindow;
    };

function normalizeCost(cost: Partial<BudgetCost>): BudgetCost {
  return {
    attempts: Math.max(0, Math.floor(cost.attempts ?? 1)),
    committedChanges: Math.max(0, Math.floor(cost.committedChanges ?? 0)),
    uiTransitions: Math.max(0, Math.floor(cost.uiTransitions ?? 0)),
    newObjects: Math.max(0, Math.floor(cost.newObjects ?? 0)),
  };
}

function recordAttemptOnly(
  turnState: TurnBudgetState,
  workspaceWindow: WorkspaceBudgetWindow,
  attempts: number,
  nowMs: number,
): { turnState: TurnBudgetState; workspaceWindow: WorkspaceBudgetWindow } {
  const pruned = pruneWorkspaceBudgetWindow(workspaceWindow, nowMs);
  return {
    turnState: {
      ...turnState,
      attemptsUsed: turnState.attemptsUsed + attempts,
    },
    workspaceWindow: {
      workspaceId: pruned.workspaceId,
      events:
        attempts > 0
          ? [
              ...pruned.events,
              {
                timestampMs: nowMs,
                attempts,
                committedChanges: 0,
                newObjects: 0,
              },
            ]
          : pruned.events,
    },
  };
}

/**
 * Atomically reserves the full combined-call cost before any write.
 * Even when rejected, the attempted call consumes attempt budget.
 */
export function reserveBudget(
  turnState: TurnBudgetState,
  workspaceWindow: WorkspaceBudgetWindow,
  rawCost: Partial<BudgetCost>,
  reservationId: string,
  nowMs: number = Date.now(),
): ReserveBudgetResult {
  const cost = normalizeCost(rawCost);
  const prunedWindow = pruneWorkspaceBudgetWindow(workspaceWindow, nowMs);
  const wsUsage = getWorkspaceWindowUsage(prunedWindow, nowMs);

  const nextTurnAttempts = turnState.attemptsUsed + cost.attempts;
  const nextTurnChanges =
    turnState.committedChangesUsed +
    turnState.committedChangesReserved +
    cost.committedChanges;
  const nextTurnUi =
    turnState.uiTransitionsUsed +
    turnState.uiTransitionsReserved +
    cost.uiTransitions;
  const nextTurnNewObjects =
    turnState.newObjectsUsed + turnState.newObjectsReserved + cost.newObjects;

  const nextWsAttempts = wsUsage.attempts + cost.attempts;
  const nextWsChanges = wsUsage.committedChanges + cost.committedChanges;
  const nextWsNewObjects = wsUsage.newObjects + cost.newObjects;

  let failureReason: string | null = null;
  if (nextTurnAttempts > MAX_TURN_TOOL_ATTEMPTS) {
    failureReason = 'Per-turn tool attempt budget exceeded.';
  } else if (nextTurnChanges > MAX_TURN_COMMITTED_CHANGES) {
    failureReason = 'Per-turn committed object change budget exceeded.';
  } else if (nextTurnUi > MAX_TURN_UI_TRANSITIONS) {
    failureReason = 'Per-turn UI transition budget exceeded.';
  } else if (nextTurnNewObjects > MAX_TURN_NEW_OBJECTS) {
    failureReason = 'Per-turn new object budget exceeded.';
  } else if (nextWsAttempts > MAX_WORKSPACE_WINDOW_ATTEMPTS) {
    failureReason = 'Workspace 60-second tool attempt budget exceeded.';
  } else if (nextWsChanges > MAX_WORKSPACE_WINDOW_COMMITTED_CHANGES) {
    failureReason = 'Workspace 60-second committed change budget exceeded.';
  } else if (nextWsNewObjects > MAX_WORKSPACE_WINDOW_NEW_OBJECTS) {
    failureReason = 'Workspace 60-second new object budget exceeded.';
  }

  if (failureReason !== null) {
    const recorded = recordAttemptOnly(
      turnState,
      prunedWindow,
      cost.attempts,
      nowMs,
    );
    return {
      ok: false,
      reason: failureReason,
      turnState: recorded.turnState,
      workspaceWindow: recorded.workspaceWindow,
    };
  }

  const nextTurnState: TurnBudgetState = {
    attemptsUsed: nextTurnAttempts,
    committedChangesUsed: turnState.committedChangesUsed,
    committedChangesReserved:
      turnState.committedChangesReserved + cost.committedChanges,
    uiTransitionsUsed: turnState.uiTransitionsUsed,
    uiTransitionsReserved: turnState.uiTransitionsReserved + cost.uiTransitions,
    newObjectsUsed: turnState.newObjectsUsed,
    newObjectsReserved: turnState.newObjectsReserved + cost.newObjects,
  };

  const nextWindow: WorkspaceBudgetWindow = {
    workspaceId: prunedWindow.workspaceId,
    events:
      cost.attempts > 0
        ? [
            ...prunedWindow.events,
            {
              timestampMs: nowMs,
              attempts: cost.attempts,
              committedChanges: 0,
              newObjects: 0,
            },
          ]
        : prunedWindow.events,
  };

  return {
    ok: true,
    turnState: nextTurnState,
    workspaceWindow: nextWindow,
    reservation: {
      reservationId,
      cost,
      status: 'reserved',
    },
  };
}

export function commitBudgetReservation(
  turnState: TurnBudgetState,
  workspaceWindow: WorkspaceBudgetWindow,
  reservation: BudgetReservation,
  actualCommitCost?: Partial<
    Pick<BudgetCost, 'committedChanges' | 'uiTransitions' | 'newObjects'>
  >,
  nowMs: number = Date.now(),
): {
  turnState: TurnBudgetState;
  workspaceWindow: WorkspaceBudgetWindow;
  reservation: BudgetReservation;
} {
  if (reservation.status !== 'reserved') {
    return { turnState, workspaceWindow, reservation };
  }

  const committedChanges = Math.min(
    reservation.cost.committedChanges,
    Math.max(
      0,
      actualCommitCost?.committedChanges ?? reservation.cost.committedChanges,
    ),
  );
  const uiTransitions = Math.min(
    reservation.cost.uiTransitions,
    Math.max(
      0,
      actualCommitCost?.uiTransitions ?? reservation.cost.uiTransitions,
    ),
  );
  const newObjects = Math.min(
    reservation.cost.newObjects,
    Math.max(0, actualCommitCost?.newObjects ?? reservation.cost.newObjects),
  );

  const nextTurnState: TurnBudgetState = {
    ...turnState,
    committedChangesUsed: turnState.committedChangesUsed + committedChanges,
    committedChangesReserved: Math.max(
      0,
      turnState.committedChangesReserved - reservation.cost.committedChanges,
    ),
    uiTransitionsUsed: turnState.uiTransitionsUsed + uiTransitions,
    uiTransitionsReserved: Math.max(
      0,
      turnState.uiTransitionsReserved - reservation.cost.uiTransitions,
    ),
    newObjectsUsed: turnState.newObjectsUsed + newObjects,
    newObjectsReserved: Math.max(
      0,
      turnState.newObjectsReserved - reservation.cost.newObjects,
    ),
  };

  const pruned = pruneWorkspaceBudgetWindow(workspaceWindow, nowMs);
  const nextWindow: WorkspaceBudgetWindow = {
    workspaceId: pruned.workspaceId,
    events:
      committedChanges > 0 || newObjects > 0
        ? [
            ...pruned.events,
            {
              timestampMs: nowMs,
              attempts: 0,
              committedChanges,
              newObjects,
            },
          ]
        : pruned.events,
  };

  return {
    turnState: nextTurnState,
    workspaceWindow: nextWindow,
    reservation: {
      ...reservation,
      status: 'committed',
    },
  };
}

export function releaseBudgetReservation(
  turnState: TurnBudgetState,
  reservation: BudgetReservation,
): { turnState: TurnBudgetState; reservation: BudgetReservation } {
  if (reservation.status !== 'reserved') {
    return { turnState, reservation };
  }

  return {
    turnState: {
      ...turnState,
      committedChangesReserved: Math.max(
        0,
        turnState.committedChangesReserved - reservation.cost.committedChanges,
      ),
      uiTransitionsReserved: Math.max(
        0,
        turnState.uiTransitionsReserved - reservation.cost.uiTransitions,
      ),
      newObjectsReserved: Math.max(
        0,
        turnState.newObjectsReserved - reservation.cost.newObjects,
      ),
    },
    reservation: {
      ...reservation,
      status: 'released',
    },
  };
}
