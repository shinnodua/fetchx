import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { PendingDuplicateRequest } from '../../features/workspace/hooks/requestAssistantControllerTypes';
import type { RequestItem } from '../../features/workspace/types';
import {
  type AssistantSession,
  type BlockedAction,
  invalidatePendingDecision,
  isTerminalSessionState,
  type PendingDecision,
  type PendingDecisionInvalidationReason,
  revokeAssistantSession,
  type SecretFinding,
  type UndoConflict,
  type UndoEntry,
} from '../../features/workspace/utils/assistant';
import { stopMcpAssistantSession } from '../../services/platform';
import {
  createAssistantChatMessage,
  executeControllerUndo,
  executeCreateDuplicateAction,
  executeUpdateDuplicateAction,
  revokeWorkspaceAssistantScope,
  stopActiveAssistantSession,
} from './controllerActions';
import type { AiAssistantChatMessage } from './useAiAssistantChatStore';

export interface ControllerSecurityState {
  secretFindings: readonly SecretFinding[];
  blockedAction: BlockedAction | null;
  pendingDecisions: PendingDecision[];
  undoEntries: UndoEntry[];
  undoConflicts: readonly UndoConflict[];
}

export function createControllerSecurityHandlers(params: {
  activeWorkspaceId: string;
  activeRequest: RequestItem | null;
  selectedAgentId: string | null;
  security: ControllerSecurityState;
  setSecurity: Dispatch<SetStateAction<ControllerSecurityState>>;
  pendingDuplicateRequest: PendingDuplicateRequest | null;
  setPendingDuplicateRequest: (value: PendingDuplicateRequest | null) => void;
  setDialogs: Dispatch<
    SetStateAction<{ open: boolean; connect: boolean; clear: boolean }>
  >;
  setStatus: Dispatch<
    SetStateAction<{
      connecting: boolean;
      error: string | null;
      sending: boolean;
      stopping: boolean;
    }>
  >;
  sessionRef: MutableRefObject<AssistantSession | null>;
  stopRequestedRef: MutableRefObject<boolean>;
  revisionsByIdRef: MutableRefObject<Record<string, number>>;
  grantScopeInStore: (workspaceId: string, agentId: string) => void;
  revokeScopeInStore: (workspaceId: string, agentId?: string) => void;
  appendMessage: (message: AiAssistantChatMessage) => void;
}) {
  const invalidateAllPendingDecisions = (
    reason: PendingDecisionInvalidationReason,
  ) => {
    params.setSecurity((s) => ({
      ...s,
      pendingDecisions: s.pendingDecisions.map((d) =>
        invalidatePendingDecision(d, reason),
      ),
    }));
    params.setPendingDuplicateRequest(null);
  };

  const revokeActiveSessionAndDecisions = () => {
    if (
      params.sessionRef.current &&
      !isTerminalSessionState(params.sessionRef.current.state)
    ) {
      const activeSession = params.sessionRef.current;
      params.stopRequestedRef.current = true;
      params.sessionRef.current = revokeAssistantSession(
        activeSession,
        'revoked',
      );
      void stopMcpAssistantSession({
        sessionId: activeSession.sessionId,
        epoch: activeSession.epoch,
      }).catch(() => undefined);
    }
    invalidateAllPendingDecisions('revoked');
  };

  return {
    invalidateAllPendingDecisions,
    revokeActiveSessionAndDecisions,

    grantWorkspaceScope: () => {
      if (!params.selectedAgentId) return;
      params.grantScopeInStore(
        params.activeWorkspaceId,
        params.selectedAgentId,
      );
      params.setSecurity((s) => ({ ...s, blockedAction: null }));
    },

    revokeWorkspaceScope: async () => {
      params.revokeScopeInStore(
        params.activeWorkspaceId,
        params.selectedAgentId ?? undefined,
      );
      invalidateAllPendingDecisions('revoked');
      params.sessionRef.current = await revokeWorkspaceAssistantScope(
        params.activeWorkspaceId,
        params.sessionRef.current,
      );
    },

    handleStop: async () => {
      params.stopRequestedRef.current = true;
      invalidateAllPendingDecisions('stopped');
      params.setStatus((s) => ({ ...s, stopping: true, sending: false }));
      try {
        params.sessionRef.current = await stopActiveAssistantSession(
          params.sessionRef.current,
        );
      } finally {
        params.setStatus((s) => ({ ...s, stopping: false }));
      }
    },

    handleCreateDuplicateRequest: () => {
      if (!params.pendingDuplicateRequest) return;
      const { createdRequest, undoEntry } = executeCreateDuplicateAction({
        response: params.pendingDuplicateRequest.response,
        activeRequest: params.activeRequest,
        activeWorkspaceId: params.activeWorkspaceId,
        taskId: params.sessionRef.current?.taskId ?? 'duplicate-picker',
        revisionsById: params.revisionsByIdRef.current,
      });
      if (undoEntry) {
        params.setSecurity((s) => ({
          ...s,
          undoEntries: [undoEntry, ...s.undoEntries],
        }));
      }
      params.setPendingDuplicateRequest(null);
      params.appendMessage(
        createAssistantChatMessage('user', 'Create a new request.'),
      );
      if (createdRequest) {
        params.setDialogs((d) => ({ ...d, open: false }));
      }
    },

    handleUpdateDuplicateRequest: () => {
      if (!params.pendingDuplicateRequest) return;
      const { existingRequest, response } = params.pendingDuplicateRequest;
      const { updated, consumedDecision } = executeUpdateDuplicateAction({
        existingRequest,
        response,
        activeWorkspaceId: params.activeWorkspaceId,
        revisionsById: params.revisionsByIdRef.current,
        pendingDecisions: params.security.pendingDecisions,
      });
      if (consumedDecision) {
        params.setSecurity((s) => ({
          ...s,
          pendingDecisions: s.pendingDecisions.map((d) =>
            d.decisionId === consumedDecision.decisionId ? consumedDecision : d,
          ),
        }));
      }
      params.setPendingDuplicateRequest(null);
      if (!updated) return;
      params.appendMessage(
        createAssistantChatMessage('user', `Update ${existingRequest.name}.`),
      );
      params.appendMessage(
        createAssistantChatMessage(
          'assistant',
          `Updated ${existingRequest.name}.`,
        ),
      );
      params.setDialogs((d) => ({ ...d, open: false }));
    },

    handleUndo: (undoId: string) => {
      const res = executeControllerUndo({
        undoId,
        undoEntries: params.security.undoEntries,
        revisionsById: params.revisionsByIdRef.current,
      });
      params.setSecurity((s) => ({
        ...s,
        undoEntries: res.nextEntries,
        undoConflicts: res.conflicts,
      }));
      return { applied: res.applied, conflicts: res.conflicts };
    },
  };
}
