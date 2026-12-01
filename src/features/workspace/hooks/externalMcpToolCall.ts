import type {
  ExternalMcpToolCallEvent,
  SubmitExternalMcpToolResultInput,
} from '../../../services/platform';
import {
  resolveWorkspaceAgentScope,
  useAiAssistantStore,
} from '../../../store';
import { createObjectBoundWorkspaceAdapter } from '../../../store/assistant/assistantWorkspaceAdapter';
import { executeMcpToolBatch } from '../../../store/assistant/mcpToolRunner';
import {
  type BlockedAction,
  createAssistantSession,
  createBlockedAction,
  createTurnBudgetState,
  loadWorkspaceBudgetWindow,
  saveWorkspaceBudgetWindow,
  type UndoEntry,
} from '../utils/assistant';

export const EXTERNAL_MCP_AGENT_ID = 'external-mcp';

export interface ExternalMcpActivity {
  id: string;
  workspaceId: string;
  toolName: string;
  safeMessage: string;
  objectId: string | null;
  mutationCount: number;
  timestampMs: number;
}

export function revokeExternalScopeEverywhere(activeWorkspaceId: string): void {
  const store = useAiAssistantStore.getState();
  const suffix = `:${EXTERNAL_MCP_AGENT_ID}`;
  const wsIds = new Set([
    activeWorkspaceId,
    ...Object.keys(store.grantedScopesByWorkspace),
  ]);
  for (const key of Object.keys(store.grantedScopesByWorkspaceAndAgent)) {
    if (key.endsWith(suffix)) wsIds.add(key.slice(0, -suffix.length));
  }
  for (const wsId of wsIds) {
    store.revokeWorkspaceScope(wsId, EXTERNAL_MCP_AGENT_ID);
  }
}

function extractSafeObjectId(
  content: unknown,
  undoEntries: readonly UndoEntry[],
): string | null {
  if (content && typeof content === 'object' && !Array.isArray(content)) {
    const record = content as Record<string, unknown>;
    for (const key of ['requestId', 'collectionId', 'objectId', 'id']) {
      if (typeof record[key] === 'string' && record[key].trim()) {
        return record[key];
      }
    }
  }
  const patch = undoEntries[0]?.patches[0];
  if (!patch) return null;
  if ('requestId' in patch) return patch.requestId;
  if ('collectionId' in patch) return patch.collectionId;
  return null;
}

function formatSafeActivityMessage(toolName: string, content: unknown): string {
  if (content && typeof content === 'object' && !Array.isArray(content)) {
    const record = content as Record<string, unknown>;
    if (typeof record.name === 'string' && record.name.trim()) {
      return `"${record.name.trim()}"`;
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error.trim();
    }
  }
  return `Executed ${toolName}`;
}

export async function processExternalMcpToolCall(params: {
  event: ExternalMcpToolCallEvent;
  bridgeEpoch: number;
  protocolVersion: string;
  activeWorkspaceId: string;
  activeObjectId: string | null;
  revisionsById: Record<string, number>;
  submitToolResult: (input: SubmitExternalMcpToolResultInput) => Promise<void>;
  onUndoEntries: (entries: UndoEntry[]) => void;
  onBlockedAction?: (action: BlockedAction) => void;
  onActivity: (activity: ExternalMcpActivity) => void;
  nowMs?: number;
}): Promise<void> {
  const { event, activeWorkspaceId, nowMs = Date.now() } = params;
  const aiState = useAiAssistantStore.getState();
  const activeScope = resolveWorkspaceAgentScope({
    workspaceId: activeWorkspaceId,
    agentId: EXTERNAL_MCP_AGENT_ID,
    grantedScopesByWorkspace: aiState.grantedScopesByWorkspace,
    grantedScopesByWorkspaceAndAgent: aiState.grantedScopesByWorkspaceAndAgent,
  });

  if (!activeScope) {
    const errorMessage = 'Workspace assistant scope is not granted in Fetchx.';
    params.onBlockedAction?.(
      createBlockedAction({
        reasonClass: 'capability-denied',
        notPerformedStep: `Blocked external MCP tool ${event.name}: ${errorMessage}`,
      }),
    );
    await params.submitToolResult({
      requestId: event.requestId,
      isError: true,
      content: { error: errorMessage },
    });
    return;
  }

  const session = createAssistantSession({
    sessionId: `external-mcp-${params.bridgeEpoch}`,
    taskId: event.operationId,
    workspaceId: activeWorkspaceId,
    runtimeProfileId: EXTERNAL_MCP_AGENT_ID,
    runtimeVersion: params.protocolVersion,
    grantedCapabilities: activeScope.capabilities,
    nowMs,
  });

  const batch = executeMcpToolBatch(
    [
      {
        callId: event.requestId,
        operationId: event.operationId,
        name: event.name,
        arguments: event.arguments,
      },
    ],
    {
      session,
      expectedEpoch: session.epoch,
      activeObjectId: params.activeObjectId,
      turnBudget: createTurnBudgetState(),
      workspaceBudget: loadWorkspaceBudgetWindow(activeWorkspaceId),
      workspace: createObjectBoundWorkspaceAdapter(params.revisionsById),
      nowMs,
    },
  );

  saveWorkspaceBudgetWindow(batch.workspaceBudget);
  if (batch.undoEntries.length > 0) params.onUndoEntries(batch.undoEntries);
  if (batch.blockedAction) params.onBlockedAction?.(batch.blockedAction);

  const result = batch.results[0];
  const content = result?.content ?? {
    error: 'Tool execution produced no result.',
  };
  await params.submitToolResult({
    requestId: event.requestId,
    isError: Boolean(result?.isError ?? true),
    content,
  });

  params.onActivity({
    id: event.requestId,
    workspaceId: activeWorkspaceId,
    toolName: event.name,
    safeMessage: formatSafeActivityMessage(event.name, content),
    objectId: extractSafeObjectId(content, batch.undoEntries),
    mutationCount: batch.undoEntries.reduce(
      (sum, entry) => sum + entry.patches.length,
      0,
    ),
    timestampMs: nowMs,
  });
}
