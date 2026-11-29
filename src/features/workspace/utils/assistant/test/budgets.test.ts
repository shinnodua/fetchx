import { describe, expect, test } from 'bun:test';
import {
  commitBudgetReservation,
  createTurnBudgetState,
  createWorkspaceBudgetWindow,
  getWorkspaceWindowUsage,
  loadWorkspaceBudgetWindow,
  MAX_TURN_NEW_OBJECTS,
  MAX_TURN_TOOL_ATTEMPTS,
  MAX_TURN_UI_TRANSITIONS,
  MAX_WORKSPACE_WINDOW_COMMITTED_CHANGES,
  releaseBudgetReservation,
  reserveBudget,
  type StorageLike,
  saveWorkspaceBudgetWindow,
  WORKSPACE_BUDGET_WINDOW_MS,
} from '../budgets';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('assistant budgets', () => {
  test('atomically reserves full combined-call cost before any write and rejects partial overflow', () => {
    let turn = createTurnBudgetState();
    let ws = createWorkspaceBudgetWindow('ws-1');
    const t0 = 1_000_000;

    // Reserve 4 new objects (succeeds, limit is 5)
    const first = reserveBudget(
      turn,
      ws,
      { attempts: 1, committedChanges: 4, newObjects: 4 },
      'res-1',
      t0,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const committed = commitBudgetReservation(
      first.turnState,
      first.workspaceWindow,
      first.reservation,
      undefined,
      t0 + 10,
    );
    turn = committed.turnState;
    ws = committed.workspaceWindow;

    // Combined call needing 2 new objects (4 + 2 = 6 > 5) must fail atomically
    // without reserving/committing ANY new object, while still consuming attempt budget.
    const second = reserveBudget(
      turn,
      ws,
      { attempts: 1, committedChanges: 2, newObjects: 2 },
      'res-2',
      t0 + 20,
    );
    expect(second.ok).toBe(false);
    expect(second.turnState.attemptsUsed).toBe(2);
    expect(second.turnState.newObjectsUsed).toBe(4);
    expect(second.turnState.newObjectsReserved).toBe(0);
    expect(second.turnState.committedChangesUsed).toBe(4);
    expect(second.turnState.committedChangesReserved).toBe(0);
    expect(MAX_TURN_NEW_OBJECTS).toBe(5);
  });

  test('enforces per-turn UI transition and tool attempt caps and releases unused reservations', () => {
    let turn = createTurnBudgetState();
    let ws = createWorkspaceBudgetWindow('ws-1');
    const t0 = 2_000_000;

    // Reserve 3 UI transitions (max)
    const uiRes = reserveBudget(
      turn,
      ws,
      { attempts: 1, uiTransitions: MAX_TURN_UI_TRANSITIONS },
      'ui-1',
      t0,
    );
    expect(uiRes.ok).toBe(true);
    if (!uiRes.ok) return;

    // Release instead of commit: UI transitions freed, attempt stays consumed
    const released = releaseBudgetReservation(
      uiRes.turnState,
      uiRes.reservation,
    );
    turn = released.turnState;
    ws = uiRes.workspaceWindow;
    expect(turn.attemptsUsed).toBe(1);
    expect(turn.uiTransitionsReserved).toBe(0);

    // Exhaust remaining tool attempts
    for (let i = 1; i < MAX_TURN_TOOL_ATTEMPTS; i++) {
      const res = reserveBudget(turn, ws, { attempts: 1 }, `a-${i}`, t0 + i);
      expect(res.ok).toBe(true);
      if (res.ok) {
        turn = res.turnState;
        ws = res.workspaceWindow;
      }
    }

    const overflow = reserveBudget(
      turn,
      ws,
      { attempts: 1 },
      'overflow',
      t0 + 100,
    );
    expect(overflow.ok).toBe(false);
  });

  test('persists rolling 60s workspace window across reconnect/workspace round-trips and prunes expired events', () => {
    const storage = createMemoryStorage();
    const t0 = 5_000_000;
    let turn = createTurnBudgetState();
    let ws = createWorkspaceBudgetWindow('ws-persist');

    // Commit 20 changes across 2 turns within 60s
    for (let i = 0; i < 2; i++) {
      turn = createTurnBudgetState();
      const res = reserveBudget(
        turn,
        ws,
        { attempts: 1, committedChanges: 10 },
        `r-${i}`,
        t0 + i * 1000,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        const committed = commitBudgetReservation(
          res.turnState,
          res.workspaceWindow,
          res.reservation,
          undefined,
          t0 + i * 1000,
        );
        ws = committed.workspaceWindow;
      }
    }

    saveWorkspaceBudgetWindow(ws, t0 + 2000, storage);

    // Reconnect / reload workspace window 10s later: still at 20/20 committed changes
    const reloaded = loadWorkspaceBudgetWindow(
      'ws-persist',
      t0 + 10_000,
      storage,
    );
    expect(
      getWorkspaceWindowUsage(reloaded, t0 + 10_000).committedChanges,
    ).toBe(MAX_WORKSPACE_WINDOW_COMMITTED_CHANGES);

    const blocked = reserveBudget(
      createTurnBudgetState(),
      reloaded,
      { attempts: 1, committedChanges: 1 },
      'r-blocked',
      t0 + 10_000,
    );
    expect(blocked.ok).toBe(false);

    // After 60s window expires, old events are pruned
    const afterWindow = loadWorkspaceBudgetWindow(
      'ws-persist',
      t0 + WORKSPACE_BUDGET_WINDOW_MS + 2000,
      storage,
    );
    expect(
      getWorkspaceWindowUsage(
        afterWindow,
        t0 + WORKSPACE_BUDGET_WINDOW_MS + 2000,
      ).committedChanges,
    ).toBe(0);
  });
});
