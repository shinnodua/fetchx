export const PENDING_DECISION_TTL_MS = 5 * 60 * 1000;
export const MAX_BLOCKED_ACTION_SHORTCUTS = 2;

export type PendingDecisionKind =
  | 'duplicate-target'
  | 'replace-draft'
  | 'save-collection'
  | 'confirm-action';

export type PendingDecisionInvalidationReason =
  | 'expired'
  | 'stopped'
  | 'revoked'
  | 'disconnected'
  | 'cleared'
  | 'workspace-switched'
  | 'object-edited'
  | 'already-consumed';

export interface PendingDecision {
  decisionId: string;
  taskId: string;
  workspaceId: string;
  objectId: string;
  revision: number;
  operationId: string;
  epoch: number;
  kind: PendingDecisionKind;
  createdAtMs: number;
  expiresAtMs: number;
  consumed: boolean;
  invalidatedReason: PendingDecisionInvalidationReason | null;
}

export function createPendingDecision(params: {
  decisionId: string;
  taskId: string;
  workspaceId: string;
  objectId: string;
  revision: number;
  operationId: string;
  epoch: number;
  kind: PendingDecisionKind;
  nowMs?: number;
}): PendingDecision {
  const nowMs = params.nowMs ?? Date.now();
  return {
    decisionId: params.decisionId,
    taskId: params.taskId,
    workspaceId: params.workspaceId,
    objectId: params.objectId,
    revision: params.revision,
    operationId: params.operationId,
    epoch: params.epoch,
    kind: params.kind,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + PENDING_DECISION_TTL_MS,
    consumed: false,
    invalidatedReason: null,
  };
}

export function invalidatePendingDecision(
  decision: PendingDecision,
  reason: PendingDecisionInvalidationReason,
): PendingDecision {
  if (decision.invalidatedReason !== null) {
    return decision;
  }
  return {
    ...decision,
    invalidatedReason: reason,
  };
}

export type ConsumeDecisionResult =
  | { ok: true; decision: PendingDecision }
  | { ok: false; reason: PendingDecisionInvalidationReason | 'mismatch' };

export function consumePendingDecision(
  decision: PendingDecision,
  context: {
    taskId: string;
    workspaceId: string;
    objectId: string;
    revision: number;
    operationId: string;
    epoch: number;
  },
  nowMs: number = Date.now(),
): ConsumeDecisionResult {
  if (decision.consumed) {
    return { ok: false, reason: 'already-consumed' };
  }
  if (decision.invalidatedReason !== null) {
    return { ok: false, reason: decision.invalidatedReason };
  }
  if (nowMs >= decision.expiresAtMs) {
    return { ok: false, reason: 'expired' };
  }
  if (
    decision.taskId !== context.taskId ||
    decision.workspaceId !== context.workspaceId ||
    decision.objectId !== context.objectId ||
    decision.revision !== context.revision ||
    decision.operationId !== context.operationId ||
    decision.epoch !== context.epoch
  ) {
    return { ok: false, reason: 'mismatch' };
  }

  return {
    ok: true,
    decision: {
      ...decision,
      consumed: true,
    },
  };
}

export type BlockedReasonClass =
  | 'capability-denied'
  | 'execution-prohibited'
  | 'environment-prohibited'
  | 'credential-policy'
  | 'budget-exceeded'
  | 'session-terminal'
  | 'stale-revision'
  | 'validation-failed'
  | 'runtime-unqualified';

export const USER_SHORTCUT_DESTINATIONS = [
  'environment-manager',
  'rpc-manager',
  'agent-manager',
  'workspace-manager',
  'request-review',
  'response-view',
  'logs-view',
  'credential-review',
] as const;

export type UserShortcutDestination =
  (typeof USER_SHORTCUT_DESTINATIONS)[number];

const ALLOWED_SHORTCUT_DESTINATIONS: ReadonlySet<string> = new Set(
  USER_SHORTCUT_DESTINATIONS,
);

export interface UserShortcut {
  destination: UserShortcutDestination;
  targetWorkspaceId: string;
  targetObjectId?: string;
  labelKey: string;
}

export interface BlockedAction {
  reasonClass: BlockedReasonClass;
  notPerformedStep: string;
  shortcuts: readonly UserShortcut[];
}

export function createBlockedAction(params: {
  reasonClass: BlockedReasonClass;
  notPerformedStep: string;
  shortcuts?: readonly UserShortcut[];
}): BlockedAction {
  const shortcuts = (params.shortcuts ?? [])
    .filter((s) => ALLOWED_SHORTCUT_DESTINATIONS.has(s.destination))
    .slice(0, MAX_BLOCKED_ACTION_SHORTCUTS);

  return {
    reasonClass: params.reasonClass,
    notPerformedStep: params.notPerformedStep,
    shortcuts,
  };
}

export interface UserShortcutDispatchContext {
  isUserGesture: boolean;
  currentWorkspaceId: string;
  knownObjectIds: ReadonlySet<string>;
}

export type UserShortcutDispatchResult =
  | {
      allowed: true;
      destination: UserShortcutDestination;
      targetObjectId?: string;
    }
  | { allowed: false; reason: string };

export function validateUserShortcutDispatch(
  shortcut: UserShortcut,
  context: UserShortcutDispatchContext,
): UserShortcutDispatchResult {
  if (!context.isUserGesture) {
    return {
      allowed: false,
      reason: 'Shortcuts require a direct user gesture.',
    };
  }
  if (!ALLOWED_SHORTCUT_DESTINATIONS.has(shortcut.destination)) {
    return {
      allowed: false,
      reason: 'Shortcut destination is not allowlisted.',
    };
  }
  if (shortcut.targetWorkspaceId !== context.currentWorkspaceId) {
    return {
      allowed: false,
      reason: 'Shortcut belongs to a different workspace.',
    };
  }
  if (
    shortcut.targetObjectId !== undefined &&
    !context.knownObjectIds.has(shortcut.targetObjectId)
  ) {
    return {
      allowed: false,
      reason: 'Shortcut target object no longer exists.',
    };
  }

  return {
    allowed: true,
    destination: shortcut.destination,
    targetObjectId: shortcut.targetObjectId,
  };
}

export type SideEffectOrigin = 'user' | 'assistant';

export type SideEffectKind =
  | 'auto-load-abi'
  | 'remote-sync'
  | 'network-execution';

export interface SideEffectContext {
  origin: SideEffectOrigin;
  allowAutoLoadAbi: boolean;
  allowRemoteSync: boolean;
  allowNetworkExecution: boolean;
}

export function createUserSideEffectContext(): SideEffectContext {
  return {
    origin: 'user',
    allowAutoLoadAbi: true,
    allowRemoteSync: true,
    allowNetworkExecution: true,
  };
}

export function createAssistantSideEffectContext(): SideEffectContext {
  return {
    origin: 'assistant',
    allowAutoLoadAbi: false,
    allowRemoteSync: false,
    allowNetworkExecution: false,
  };
}

export function canTriggerSideEffect(
  context: SideEffectContext,
  effect: SideEffectKind,
): boolean {
  if (context.origin === 'assistant') return false;
  switch (effect) {
    case 'auto-load-abi':
      return context.allowAutoLoadAbi;
    case 'remote-sync':
      return context.allowRemoteSync;
    case 'network-execution':
      return context.allowNetworkExecution;
  }
}
