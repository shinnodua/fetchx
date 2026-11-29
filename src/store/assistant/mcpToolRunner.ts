import {
  ALLOWED_MCP_TOOL_NAMES,
  type AssistantCapability,
  type AssistantSession,
  type AssistantToolName,
  type BlockedAction,
  type BudgetCost,
  commitBudgetReservation,
  createAssistantSideEffectContext,
  createBlockedAction,
  createTurnBudgetState,
  projectSafeContext,
  releaseBudgetReservation,
  reserveBudget,
  saveWorkspaceBudgetWindow,
  type TurnBudgetState,
  type UndoEntry,
  verifySessionEpoch,
  type WorkspaceBudgetWindow,
} from '../../features/workspace/utils/assistant';
import type { AssistantActionWorkspace } from '../../features/workspace/utils/assistantActionExecutor';
import {
  type McpToolExecutionResult,
  type McpTurnOutcome,
  runMcpAssistantTurn,
  submitMcpAssistantToolResults,
  type ValidatedMcpToolCall,
} from '../../services/platform';
import { dispatchAllowedMcpToolCall } from './mcpToolHandlers';

const TOOL_REQUIRED_CAPABILITY: Record<AssistantToolName, AssistantCapability> =
  {
    'ui.get_context': 'context:read-safe',
    'collections.list': 'collection:list-safe',
    'requests.search': 'request:search-local',
    'requests.open': 'request:open',
    'requests.create_draft': 'draft:create',
    'requests.patch_draft': 'draft:patch',
    'requests.import_curl': 'curl:parse',
    'collections.create': 'collection:create',
    'collections.rename': 'collection:create',
    'requests.save_to_collection': 'collection:save-draft',
    'ui.show_request_section': 'ui:navigate-safe',
    'ui.show_response': 'ui:navigate-safe',
    'ui.show_logs': 'ui:navigate-safe',
    'ui.show_search': 'ui:navigate-safe',
  };

const TOOL_BUDGET_COST: Record<AssistantToolName, BudgetCost> = {
  'ui.get_context': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 0,
    newObjects: 0,
  },
  'collections.list': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 0,
    newObjects: 0,
  },
  'requests.search': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 0,
    newObjects: 0,
  },
  'requests.open': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 1,
    newObjects: 0,
  },
  'requests.create_draft': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 1,
  },
  'requests.patch_draft': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 0,
  },
  'requests.import_curl': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 1,
  },
  'collections.create': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 1,
  },
  'collections.rename': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 0,
  },
  'requests.save_to_collection': {
    attempts: 1,
    committedChanges: 1,
    uiTransitions: 0,
    newObjects: 0,
  },
  'ui.show_request_section': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 1,
    newObjects: 0,
  },
  'ui.show_response': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 1,
    newObjects: 0,
  },
  'ui.show_logs': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 1,
    newObjects: 0,
  },
  'ui.show_search': {
    attempts: 1,
    committedChanges: 0,
    uiTransitions: 1,
    newObjects: 0,
  },
};

const ALLOWED_TOOL_SET: ReadonlySet<string> = new Set(ALLOWED_MCP_TOOL_NAMES);

export interface McpToolBatchContext {
  session: AssistantSession;
  expectedEpoch: number;
  activeObjectId: string | null;
  turnBudget: TurnBudgetState;
  workspaceBudget: WorkspaceBudgetWindow;
  workspace: AssistantActionWorkspace;
  nowMs?: number;
}

export interface McpToolBatchOutput {
  results: McpToolExecutionResult[];
  turnBudget: TurnBudgetState;
  workspaceBudget: WorkspaceBudgetWindow;
  undoEntries: UndoEntry[];
  blockedAction: BlockedAction | null;
}

export function executeMcpToolBatch(
  toolCalls: readonly ValidatedMcpToolCall[],
  ctx: McpToolBatchContext,
): McpToolBatchOutput {
  const results: McpToolExecutionResult[] = [];
  const undoEntries: UndoEntry[] = [];
  let turnBudget = ctx.turnBudget;
  let workspaceBudget = ctx.workspaceBudget;
  let blockedAction: BlockedAction | null = null;
  const nowMs = ctx.nowMs ?? Date.now();
  const sideEffectContext = createAssistantSideEffectContext();

  for (const call of toolCalls) {
    if (!verifySessionEpoch(ctx.session, ctx.expectedEpoch, nowMs)) {
      blockedAction = createBlockedAction({
        reasonClass: 'session-terminal',
        notPerformedStep: `Tool ${call.name} was not executed because the session is no longer active.`,
      });
      results.push({
        callId: call.callId,
        operationId: call.operationId,
        isError: true,
        content: { error: 'Session is stopped or expired.' },
      });
      continue;
    }

    if (!ALLOWED_TOOL_SET.has(call.name)) {
      blockedAction = createBlockedAction({
        reasonClass: 'capability-denied',
        notPerformedStep: `Tool ${call.name} is outside the fixed MCP allowlist.`,
      });
      results.push({
        callId: call.callId,
        operationId: call.operationId,
        isError: true,
        content: { error: 'Tool is not allowed.' },
      });
      continue;
    }

    const toolName = call.name as AssistantToolName;
    const requiredCap = TOOL_REQUIRED_CAPABILITY[toolName];
    if (!ctx.session.grantedCapabilities.includes(requiredCap)) {
      blockedAction = createBlockedAction({
        reasonClass: 'capability-denied',
        notPerformedStep: `Missing capability ${requiredCap} for ${toolName}.`,
      });
      results.push({
        callId: call.callId,
        operationId: call.operationId,
        isError: true,
        content: { error: 'Capability denied.' },
      });
      continue;
    }

    const reservationResult = reserveBudget(
      turnBudget,
      workspaceBudget,
      TOOL_BUDGET_COST[toolName],
      call.operationId,
      nowMs,
    );
    turnBudget = reservationResult.turnState;
    workspaceBudget = reservationResult.workspaceWindow;

    if (!reservationResult.ok) {
      blockedAction = createBlockedAction({
        reasonClass: 'budget-exceeded',
        notPerformedStep: reservationResult.reason,
      });
      results.push({
        callId: call.callId,
        operationId: call.operationId,
        isError: true,
        content: { error: reservationResult.reason },
      });
      continue;
    }

    const dispatch = dispatchAllowedMcpToolCall({
      toolName,
      call,
      session: ctx.session,
      activeObjectId: ctx.activeObjectId,
      workspace: ctx.workspace,
      sideEffectContext,
      nowMs,
    });

    if (dispatch.undoEntry) undoEntries.push(dispatch.undoEntry);
    if (dispatch.blockedAction) blockedAction = dispatch.blockedAction;

    if (dispatch.committed) {
      const commitRes = commitBudgetReservation(
        turnBudget,
        workspaceBudget,
        reservationResult.reservation,
        undefined,
        nowMs,
      );
      turnBudget = commitRes.turnState;
      workspaceBudget = commitRes.workspaceWindow;
    } else {
      const releaseRes = releaseBudgetReservation(
        turnBudget,
        reservationResult.reservation,
      );
      turnBudget = releaseRes.turnState;
    }

    results.push({
      callId: call.callId,
      operationId: call.operationId,
      isError: dispatch.isError,
      content: dispatch.content,
    });
  }

  return {
    results,
    turnBudget,
    workspaceBudget,
    undoEntries,
    blockedAction,
  };
}

export async function runMcpSessionTurnLoop(params: {
  session: AssistantSession;
  prompt: string;
  model?: string;
  activeObjectId: string | null;
  workspace: AssistantActionWorkspace;
  workspaceBudget: WorkspaceBudgetWindow;
  isStopRequested: () => boolean;
  onUndoEntries: (entries: UndoEntry[]) => void;
  onBlockedAction: (action: BlockedAction) => void;
}): Promise<{
  outcome: McpTurnOutcome;
  workspaceBudget: WorkspaceBudgetWindow;
}> {
  const wsState = params.workspace.getState();
  const safeContext = projectSafeContext({
    collections: wsState.collections,
    draftRequests: Object.values(wsState.drafts),
    activeObjectId: params.activeObjectId,
    revisionsById: wsState.revisionsById,
  });

  let turnBudget = createTurnBudgetState();
  let workspaceBudget = params.workspaceBudget;
  let outcome = await runMcpAssistantTurn({
    sessionId: params.session.sessionId,
    epoch: params.session.epoch,
    prompt: params.prompt,
    safeContext,
    model: params.model,
  });

  while (outcome.status === 'toolCallsRequired') {
    if (
      params.isStopRequested() ||
      !verifySessionEpoch(params.session, outcome.epoch)
    ) {
      break;
    }
    const batch = executeMcpToolBatch(outcome.pendingToolCalls, {
      session: params.session,
      expectedEpoch: outcome.epoch,
      activeObjectId: params.activeObjectId,
      turnBudget,
      workspaceBudget,
      workspace: params.workspace,
    });
    turnBudget = batch.turnBudget;
    workspaceBudget = batch.workspaceBudget;
    saveWorkspaceBudgetWindow(workspaceBudget);
    if (batch.undoEntries.length > 0) {
      params.onUndoEntries(batch.undoEntries);
    }
    if (batch.blockedAction) {
      params.onBlockedAction(batch.blockedAction);
    }
    outcome = await submitMcpAssistantToolResults({
      sessionId: params.session.sessionId,
      epoch: params.session.epoch,
      results: batch.results,
    });
  }

  return { outcome, workspaceBudget };
}
