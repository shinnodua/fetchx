import type { RefObject } from 'react';
import type {
  LocalAiAgent,
  LocalAiAgentModel,
} from '../../../services/platform';
import type { AiAssistantChatMessage } from '../../../store';
import type { ControllerSecurityState } from '../../../store/assistant/controllerSecurityHandlers';
import type { RequestItem } from '../types';
import type { AiAgentStructuredResponse } from '../utils/aiAgentRequest';
import type {
  BlockedAction,
  PendingDecision,
  SecretFinding,
  UndoConflict,
  UndoEntry,
  UserShortcut,
  UserShortcutDispatchResult,
} from '../utils/assistant';
import type { getRequestAssistantComposerState } from '../utils/localAiAgent';
import type { UseExternalMcpBridgeResult } from './useExternalMcpBridge';

export type LocalAgentConnectTab = 'local-agents' | 'external-mcp';

export interface PendingDuplicateRequest {
  existingRequest: RequestItem;
  response: AiAgentStructuredResponse;
}

export interface RequestAssistantController {
  agents: LocalAiAgent[];
  blockedAction: BlockedAction | null;
  chatEndRef: RefObject<HTMLDivElement | null>;
  clearSecretPreflightFindings: () => void;
  composerState: ReturnType<typeof getRequestAssistantComposerState>;
  composerValue: string;
  connectDialogTab: LocalAgentConnectTab;
  connectionError: string | null;
  dismissBlockedAction: () => void;
  dismissUndoConflicts: () => void;
  externalMcpBridge: UseExternalMcpBridgeResult;
  grantWorkspaceScope: () => void;
  handleClearChatHistory: () => void;
  handleClose: () => void;
  handleCreateDuplicateRequest: () => void;
  handleDispatchShortcut: (
    shortcut: UserShortcut,
    isUserGesture: boolean,
  ) => UserShortcutDispatchResult;
  handleOpenAssistant: () => void;
  handleOpenConnectDialog: () => void;
  handleOpenExternalMcpTab: () => void;
  handleSelectAgent: (agentId: string) => void;
  handleSend: () => Promise<void>;
  handleStop: () => Promise<void>;
  handleUndo: (undoId: string) => {
    applied: boolean;
    conflicts: readonly UndoConflict[];
  };
  handleUpdateDuplicateRequest: () => void;
  isClearHistoryDialogOpen: boolean;
  isConnectDialogOpen: boolean;
  isConnecting: boolean;
  isLoadingModels: boolean;
  isOpen: boolean;
  isPanelVisible: boolean;
  isScopeGranted: boolean;
  isSending: boolean;
  isStopping: boolean;
  messages: AiAssistantChatMessage[];
  modelLoadingError: Error | null;
  models: LocalAiAgentModel[];
  pendingDecisions: readonly PendingDecision[];
  pendingDuplicateRequest: PendingDuplicateRequest | null;
  revokeWorkspaceScope: () => Promise<void>;
  secretPreflightFindings: readonly SecretFinding[];
  selectedAgent: LocalAiAgent | null;
  selectedAgentId: string;
  selectedModelId: string;
  setComposerValue: (value: string) => void;
  setConnectDialogTab: (tab: LocalAgentConnectTab) => void;
  setIsClearHistoryDialogOpen: (isOpen: boolean) => void;
  setIsConnectDialogOpen: (isOpen: boolean) => void;
  setSelectedAgentId: (agentId: string) => void;
  setSelectedAgentModel: (agentId: string, modelId: string) => void;
  undoConflicts: readonly UndoConflict[];
  undoEntries: readonly UndoEntry[];
}

export const INITIAL_DIALOGS = { open: false, connect: false, clear: false };
export const INITIAL_STATUS = {
  connecting: false,
  error: null as string | null,
  sending: false,
  stopping: false,
};
export const INITIAL_SECURITY: ControllerSecurityState = {
  secretFindings: [],
  blockedAction: null,
  pendingDecisions: [],
  undoEntries: [],
  undoConflicts: [],
};
