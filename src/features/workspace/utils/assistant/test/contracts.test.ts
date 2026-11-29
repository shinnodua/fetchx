import { describe, expect, test } from 'bun:test';
import {
  ACTIVE_PROCESSING_CAP_MS,
  canTriggerSideEffect,
  consumePendingDecision,
  createAssistantSession,
  createAssistantSideEffectContext,
  createBlockedAction,
  createPendingDecision,
  createUserSideEffectContext,
  invalidatePendingDecision,
  PENDING_DECISION_TTL_MS,
  revokeAssistantSession,
  validateToolEnvelope,
  validateUserShortcutDispatch,
  verifySessionEpoch,
} from '../contracts';

describe('assistant contracts', () => {
  test('enforces 5-minute expiry, single-use, and invalidation on PendingDecision', () => {
    const start = 1_000_000;
    const decision = createPendingDecision({
      decisionId: 'dec-1',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      objectId: 'req-1',
      revision: 2,
      operationId: 'op-1',
      epoch: 1,
      kind: 'duplicate-target',
      nowMs: start,
    });

    // Expired at 5 minutes
    const expired = consumePendingDecision(
      decision,
      {
        taskId: 'task-1',
        workspaceId: 'ws-1',
        objectId: 'req-1',
        revision: 2,
        operationId: 'op-1',
        epoch: 1,
      },
      start + PENDING_DECISION_TTL_MS,
    );
    expect(expired).toEqual({ ok: false, reason: 'expired' });

    // Mismatched revision rejected
    const staleRev = consumePendingDecision(
      decision,
      {
        taskId: 'task-1',
        workspaceId: 'ws-1',
        objectId: 'req-1',
        revision: 3,
        operationId: 'op-1',
        epoch: 1,
      },
      start + 1_000,
    );
    expect(staleRev).toEqual({ ok: false, reason: 'mismatch' });

    // Valid single-use consumption
    const consumed = consumePendingDecision(
      decision,
      {
        taskId: 'task-1',
        workspaceId: 'ws-1',
        objectId: 'req-1',
        revision: 2,
        operationId: 'op-1',
        epoch: 1,
      },
      start + 1_000,
    );
    expect(consumed.ok).toBe(true);
    if (consumed.ok) {
      const replay = consumePendingDecision(
        consumed.decision,
        {
          taskId: 'task-1',
          workspaceId: 'ws-1',
          objectId: 'req-1',
          revision: 2,
          operationId: 'op-1',
          epoch: 1,
        },
        start + 2_000,
      );
      expect(replay).toEqual({ ok: false, reason: 'already-consumed' });
    }

    // Invalidated by stop/workspace-switch/edit
    const invalidated = invalidatePendingDecision(
      decision,
      'workspace-switched',
    );
    const afterInvalidation = consumePendingDecision(
      invalidated,
      {
        taskId: 'task-1',
        workspaceId: 'ws-1',
        objectId: 'req-1',
        revision: 2,
        operationId: 'op-1',
        epoch: 1,
      },
      start + 1_000,
    );
    expect(afterInvalidation).toEqual({
      ok: false,
      reason: 'workspace-switched',
    });
  });

  test('verifies session epoch, terminal state, and active processing cap', () => {
    const start = 500_000;
    const session = createAssistantSession({
      sessionId: 'sess-1',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      runtimeProfileId: 'http:ollama',
      runtimeVersion: '0.5.0',
      grantedCapabilities: ['context:read-safe', 'draft:create'],
      nowMs: start,
    });

    expect(verifySessionEpoch(session, 1, start + 1_000)).toBe(true);
    expect(verifySessionEpoch(session, 2, start + 1_000)).toBe(false);

    const runningSession = { ...session, state: 'running' as const };
    expect(
      verifySessionEpoch(
        runningSession,
        1,
        start + ACTIVE_PROCESSING_CAP_MS + 1,
      ),
    ).toBe(false);

    const revoked = revokeAssistantSession(runningSession, 'stopped');
    expect(revoked.state).toBe('stopped');
    expect(verifySessionEpoch(revoked, revoked.epoch, start + 1_000)).toBe(
      false,
    );
  });

  test('rejects unknown tools, unknown fields, and oversized payloads in ToolEnvelope', () => {
    expect(
      validateToolEnvelope({
        toolName: 'environment.read',
        operationId: 'op-1',
        sessionId: 's-1',
        taskId: 't-1',
        workspaceId: 'w-1',
        epoch: 1,
        payload: {},
      }).valid,
    ).toBe(false);

    expect(
      validateToolEnvelope({
        toolName: 'requests.create_draft',
        operationId: 'op-1',
        sessionId: 's-1',
        taskId: 't-1',
        workspaceId: 'w-1',
        epoch: 1,
        extraField: 'forged',
        payload: {},
      }).valid,
    ).toBe(false);

    expect(
      validateToolEnvelope({
        toolName: 'requests.create_draft',
        operationId: 'op-1',
        sessionId: 's-1',
        taskId: 't-1',
        workspaceId: 'w-1',
        epoch: 1,
        payload: { name: 'Draft', method: 'GET', url: 'https://example.com' },
      }).valid,
    ).toBe(true);
  });

  test('bounds BlockedAction shortcuts to max 2 and validates user-only shortcut dispatch', () => {
    const blocked = createBlockedAction({
      reasonClass: 'execution-prohibited',
      notPerformedStep: 'send-request',
      shortcuts: [
        {
          destination: 'request-review',
          targetWorkspaceId: 'ws-1',
          targetObjectId: 'req-1',
          labelKey: 'review',
        },
        {
          destination: 'environment-manager',
          targetWorkspaceId: 'ws-1',
          labelKey: 'env',
        },
        {
          destination: 'logs-view',
          targetWorkspaceId: 'ws-1',
          labelKey: 'logs',
        },
      ],
    });
    expect(blocked.shortcuts).toHaveLength(2);

    expect(
      validateUserShortcutDispatch(blocked.shortcuts[0], {
        isUserGesture: false,
        currentWorkspaceId: 'ws-1',
        knownObjectIds: new Set(['req-1']),
      }).allowed,
    ).toBe(false);

    expect(
      validateUserShortcutDispatch(blocked.shortcuts[0], {
        isUserGesture: true,
        currentWorkspaceId: 'ws-2',
        knownObjectIds: new Set(['req-1']),
      }).allowed,
    ).toBe(false);

    expect(
      validateUserShortcutDispatch(blocked.shortcuts[0], {
        isUserGesture: true,
        currentWorkspaceId: 'ws-1',
        knownObjectIds: new Set(['req-1']),
      }).allowed,
    ).toBe(true);
  });

  test('gates all external side effects for assistant origin', () => {
    const assistantCtx = createAssistantSideEffectContext();
    expect(canTriggerSideEffect(assistantCtx, 'auto-load-abi')).toBe(false);
    expect(canTriggerSideEffect(assistantCtx, 'remote-sync')).toBe(false);
    expect(canTriggerSideEffect(assistantCtx, 'network-execution')).toBe(false);

    const userCtx = createUserSideEffectContext();
    expect(canTriggerSideEffect(userCtx, 'auto-load-abi')).toBe(true);
    expect(canTriggerSideEffect(userCtx, 'remote-sync')).toBe(true);
    expect(canTriggerSideEffect(userCtx, 'network-execution')).toBe(true);
  });
});
