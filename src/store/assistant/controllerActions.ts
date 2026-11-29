import type { RequestItem } from '../../features/workspace/types';
import type { AiAgentStructuredResponse } from '../../features/workspace/utils/aiAgentRequest';
import {
  type AssistantCapability,
  type AssistantSession,
  type BlockedAction,
  consumePendingDecision,
  createAssistantSession,
  createAssistantSideEffectContext,
  createBlockedAction,
  isTerminalSessionState,
  type PendingDecision,
  revokeAssistantSession,
  runComposerSecretPreflight,
  type SecretFinding,
  type UndoConflict,
  type UndoEntry,
  type UserShortcut,
  type UserShortcutDispatchResult,
  validateUserShortcutDispatch,
  type WorkspaceBudgetWindow,
} from '../../features/workspace/utils/assistant';
import { executeAssistantActionPlan } from '../../features/workspace/utils/assistantActionExecutor';
import { createAssistantActionPlan } from '../../features/workspace/utils/assistantActionPlan';
import { sortLocalAiAgents } from '../../features/workspace/utils/localAiAgent';
import {
  discoverLocalAiAgents,
  isDesktopApp,
  type LocalAiAgent,
  type McpTurnOutcome,
  revokeMcpAssistantScope,
  startMcpAssistantSession,
  stopMcpAssistantSession,
} from '../../services/platform';
import { useWorkspaceStore } from '../workspace/useWorkspaceStore';
import type { AiAssistantChatMessage } from './useAiAssistantChatStore';

export const ASSISTANT_WORKING_MESSAGE =
  'Working on your request. This can take a moment.';

export const createAssistantChatMessage = (
  role: AiAssistantChatMessage['role'],
  content: string,
  isPending = false,
): AiAssistantChatMessage => ({
  id: crypto.randomUUID(),
  role,
  content,
  ...(isPending ? { isPending } : {}),
});

import {
  applyUndoEntry,
  createObjectBoundWorkspaceAdapter,
} from './assistantWorkspaceAdapter';
import { runMcpSessionTurnLoop } from './mcpToolRunner';

export type SendPrerequisiteResult =
  | { ok: true }
  | {
      ok: false;
      secretFindings?: readonly SecretFinding[];
      blockedAction?: BlockedAction;
    };

export function validateSendPrerequisites(params: {
  userMessage: string;
  selectedAgent: LocalAiAgent | null;
  activeWorkspaceId: string;
  isScopeGranted: boolean;
  isUnisolatedOptedIn?: boolean;
}): SendPrerequisiteResult {
  const preflight = runComposerSecretPreflight(params.userMessage);
  if (preflight.hasSecrets) {
    return { ok: false, secretFindings: preflight.findings };
  }
  if (!params.selectedAgent) return { ok: false };

  const isRuntimeAllowed =
    params.selectedAgent.kind === 'cli'
      ? true
      : params.selectedAgent.qualified !== false;
  if (!isRuntimeAllowed) {
    return {
      ok: false,
      blockedAction: createBlockedAction({
        reasonClass: 'runtime-unqualified',
        notPerformedStep:
          params.selectedAgent.unavailableReason ??
          'Selected local agent runtime is not qualified for MCP isolation.',
        shortcuts: [
          {
            destination: 'agent-manager',
            targetWorkspaceId: params.activeWorkspaceId,
            labelKey: 'Manage Agents',
          },
        ],
      }),
    };
  }

  if (!params.isScopeGranted) {
    return {
      ok: false,
      blockedAction: createBlockedAction({
        reasonClass: 'capability-denied',
        notPerformedStep:
          'Grant workspace assistant scope before running an MCP turn.',
        shortcuts: [
          {
            destination: 'workspace-manager',
            targetWorkspaceId: params.activeWorkspaceId,
            labelKey: 'Workspace Scope',
          },
        ],
      }),
    };
  }

  return { ok: true };
}

export function executeCreateDuplicateAction(params: {
  response: AiAgentStructuredResponse;
  activeRequest: RequestItem | null;
  activeWorkspaceId: string;
  taskId: string;
  revisionsById: Record<string, number>;
}): { createdRequest: boolean; undoEntry: UndoEntry | null } {
  const adapter = createObjectBoundWorkspaceAdapter(params.revisionsById);
  const result = createAssistantActionPlan(params.response, {
    activeRequest: params.activeRequest,
    collections: useWorkspaceStore.getState().collections,
    revisionsById: params.revisionsById,
  });
  const execRes = executeAssistantActionPlan(result.plan, adapter, {
    workspaceId: params.activeWorkspaceId,
    sideEffectContext: createAssistantSideEffectContext(),
  });
  const undoEntry: UndoEntry | null = execRes.receipt?.inversePatch
    ? {
        undoId: crypto.randomUUID(),
        operationId: execRes.receipt.operationId,
        taskId: params.taskId,
        workspaceId: params.activeWorkspaceId,
        createdAtMs: Date.now(),
        patches: [execRes.receipt.inversePatch],
        status: 'available',
      }
    : null;
  return { createdRequest: result.createdRequest, undoEntry };
}

export function executeUpdateDuplicateAction(params: {
  existingRequest: RequestItem;
  response: AiAgentStructuredResponse;
  activeWorkspaceId: string;
  revisionsById: Record<string, number>;
  pendingDecisions: readonly PendingDecision[];
}): {
  updated: boolean;
  consumedDecision: PendingDecision | null;
} {
  if (!params.response.request) {
    return { updated: false, consumedDecision: null };
  }
  const decision = params.pendingDecisions.find(
    (d) =>
      d.kind === 'duplicate-target' &&
      d.objectId === params.existingRequest.id &&
      !d.consumed,
  );
  const expectedRevision = params.revisionsById[params.existingRequest.id] ?? 1;
  let consumedDecision: PendingDecision | null = null;
  if (decision) {
    const consumed = consumePendingDecision(decision, {
      taskId: decision.taskId,
      workspaceId: params.activeWorkspaceId,
      objectId: params.existingRequest.id,
      revision: expectedRevision,
      operationId: decision.operationId,
      epoch: decision.epoch,
    });
    if (!consumed.ok) {
      return { updated: false, consumedDecision: null };
    }
    consumedDecision = consumed.decision;
  }

  const adapter = createObjectBoundWorkspaceAdapter(params.revisionsById);
  const execRes = executeAssistantActionPlan(
    {
      kind: 'update_request',
      objectId: params.existingRequest.id,
      expectedRevision,
      request: params.response.request,
    },
    adapter,
    {
      workspaceId: params.activeWorkspaceId,
      sideEffectContext: createAssistantSideEffectContext(),
    },
  );
  return { updated: execRes.changed, consumedDecision };
}

export function dispatchUserShortcut(
  shortcut: UserShortcut,
  isUserGesture: boolean,
): UserShortcutDispatchResult {
  const ws = useWorkspaceStore.getState();
  const knownObjectIds = new Set<string>([
    ...Object.keys(ws.drafts),
    ...ws.collections.flatMap((c) => c.requests.map((r) => r.id)),
  ]);
  return validateUserShortcutDispatch(shortcut, {
    isUserGesture,
    currentWorkspaceId: ws.activeWorkspaceId,
    knownObjectIds,
  });
}

export interface McpTurnExecutionParams {
  agent: LocalAiAgent;
  workspaceId: string;
  model?: string;
  isUnisolatedOptedIn?: boolean;
  capabilities: readonly AssistantCapability[];
  prompt: string;
  activeObjectId: string | null;
  revisionsById: Record<string, number>;
  workspaceBudget: WorkspaceBudgetWindow;
  isStopRequested: () => boolean;
  onSessionStarted: (session: AssistantSession) => void;
  onUndoEntries: (entries: UndoEntry[]) => void;
  onBlockedAction: (action: BlockedAction) => void;
}

export async function startAndRunMcpTurn(
  params: McpTurnExecutionParams,
): Promise<{
  outcome: McpTurnOutcome;
  workspaceBudget: WorkspaceBudgetWindow;
}> {
  const sessionInfo = await startMcpAssistantSession({
    agentId: params.agent.id,
    workspaceId: params.workspaceId,
    model: params.model,
    allowUnisolatedCli: params.agent.kind === 'cli',
  });
  const session = createAssistantSession({
    sessionId: sessionInfo.sessionId,
    taskId: sessionInfo.taskId,
    workspaceId: sessionInfo.workspaceId,
    epoch: sessionInfo.epoch,
    runtimeProfileId: params.agent.id,
    runtimeVersion: sessionInfo.mcpProtocolVersion,
    grantedCapabilities: params.capabilities,
  });
  params.onSessionStarted(session);

  const adapter = createObjectBoundWorkspaceAdapter(params.revisionsById);
  return runMcpSessionTurnLoop({
    session,
    prompt: params.prompt,
    model: params.model,
    activeObjectId: params.activeObjectId,
    workspace: adapter,
    workspaceBudget: params.workspaceBudget,
    isStopRequested: params.isStopRequested,
    onUndoEntries: params.onUndoEntries,
    onBlockedAction: params.onBlockedAction,
  });
}

export async function runMcpTurnWithMessages(
  params: McpTurnExecutionParams,
): Promise<{
  workspaceBudget: WorkspaceBudgetWindow;
  replyMessage: AiAssistantChatMessage | null;
  errorMessage: string | null;
}> {
  try {
    const loopResult = await startAndRunMcpTurn(params);
    const { outcome, workspaceBudget } = loopResult;
    if (outcome.status === 'completed') {
      return {
        workspaceBudget,
        replyMessage: createAssistantChatMessage('assistant', outcome.content),
        errorMessage: null,
      };
    }
    if (outcome.status === 'stopped') {
      return {
        workspaceBudget,
        replyMessage: createAssistantChatMessage(
          'system',
          `Assistant stopped: ${outcome.reason}`,
        ),
        errorMessage: null,
      };
    }
    return { workspaceBudget, replyMessage: null, errorMessage: null };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string' && error.trim()
          ? error
          : 'The local agent failed.';
    return {
      workspaceBudget: params.workspaceBudget,
      replyMessage: createAssistantChatMessage('assistant', message),
      errorMessage: message,
    };
  }
}

export async function stopActiveAssistantSession(
  session: AssistantSession | null,
): Promise<AssistantSession | null> {
  if (!session) return null;
  const revoked = isTerminalSessionState(session.state)
    ? session
    : revokeAssistantSession(session, 'stopped');
  if (isDesktopApp()) {
    await stopMcpAssistantSession({
      sessionId: session.sessionId,
      epoch: session.epoch,
    });
  }
  return revoked;
}

export async function revokeWorkspaceAssistantScope(
  workspaceId: string,
  session: AssistantSession | null,
): Promise<AssistantSession | null> {
  const revoked =
    session && !isTerminalSessionState(session.state)
      ? revokeAssistantSession(session, 'revoked')
      : session;
  if (isDesktopApp()) {
    await revokeMcpAssistantScope({ workspaceId }).catch(() => undefined);
  }
  return revoked;
}

export async function discoverLocalAgentsForController(
  selectedAgentId: string,
): Promise<{ agents: LocalAiAgent[]; clearSelectedAgent: boolean }> {
  const agents = sortLocalAiAgents(await discoverLocalAiAgents());
  const clearSelectedAgent = Boolean(
    isDesktopApp() &&
      selectedAgentId &&
      !agents.some((agent) => agent.id === selectedAgentId),
  );
  return { agents, clearSelectedAgent };
}

export function executeControllerUndo(params: {
  undoId: string;
  undoEntries: readonly UndoEntry[];
  revisionsById: Record<string, number>;
}): {
  applied: boolean;
  conflicts: readonly UndoConflict[];
  nextEntries: UndoEntry[];
} {
  const entry = params.undoEntries.find((u) => u.undoId === params.undoId);
  if (!entry) {
    return {
      applied: false,
      conflicts: [],
      nextEntries: [...params.undoEntries],
    };
  }
  const adapter = createObjectBoundWorkspaceAdapter(params.revisionsById);
  const res = applyUndoEntry(
    entry,
    adapter,
    createAssistantSideEffectContext(),
  );
  return {
    applied: res.applied,
    conflicts: res.conflicts,
    nextEntries: params.undoEntries.map((u) =>
      u.undoId === params.undoId
        ? { ...u, status: res.applied ? 'applied' : 'conflict' }
        : u,
    ),
  };
}
