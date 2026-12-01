import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../../components';
import type { LocalAiAgent } from '../../../services/platform';
import {
  resolveWorkspaceAgentScope,
  useAiAssistantChatStore,
  useAiAssistantStore,
  useWorkspaceStore,
} from '../../../store';
import {
  ASSISTANT_WORKING_MESSAGE,
  createAssistantChatMessage,
  discoverLocalAgentsForController,
  dispatchUserShortcut,
  runMcpTurnWithMessages,
  validateSendPrerequisites,
} from '../../../store/assistant/controllerActions';
import {
  type ControllerSecurityState,
  createControllerSecurityHandlers,
} from '../../../store/assistant/controllerSecurityHandlers';
import type { RequestItem } from '../types';
import {
  type AssistantSession,
  type BlockedAction,
  invalidatePendingDecision,
  loadWorkspaceBudgetWindow,
  saveWorkspaceBudgetWindow,
  type UndoEntry,
  type UserShortcut,
  type WorkspaceBudgetWindow,
} from '../utils/assistant';
import {
  getRequestAssistantComposerState,
  isRequestAssistantPanelVisible,
} from '../utils/localAiAgent';
import type {
  LocalAgentConnectTab,
  PendingDuplicateRequest,
  RequestAssistantController,
} from './requestAssistantControllerTypes';
import { useExternalMcpBridge } from './useExternalMcpBridge';
import { useLocalAiAgentModels } from './useLocalAiAgentModels';

export function useRequestAssistantController(
  activeRequest: RequestItem | null,
): RequestAssistantController {
  const { toast } = useToast();
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const aiStore = useAiAssistantStore();
  const {
    selectedAgentId,
    setSelectedAgentId,
    selectedAgentModels,
    setSelectedAgentModel,
  } = aiStore;
  const { messages, appendMessage, removeMessage, clearChatHistory } =
    useAiAssistantChatStore();
  const [dialogs, setDialogs] = useState({
    open: false,
    connect: false,
    clear: false,
  });
  const [connectDialogTab, setConnectDialogTab] =
    useState<LocalAgentConnectTab>('local-agents');
  const [agents, setAgents] = useState<LocalAiAgent[]>([]);
  const [status, setStatus] = useState<{
    connecting: boolean;
    error: string | null;
    sending: boolean;
    stopping: boolean;
  }>({
    connecting: false,
    error: null,
    sending: false,
    stopping: false,
  });
  const [composerValue, setComposerValue] = useState('');
  const [pendingDuplicateRequest, setPendingDuplicateRequest] =
    useState<PendingDuplicateRequest | null>(null);
  const [security, setSecurity] = useState<ControllerSecurityState>({
    secretFindings: [],
    blockedAction: null,
    pendingDecisions: [],
    undoEntries: [],
    undoConflicts: [],
  });

  const chatEndRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<AssistantSession | null>(null);
  const stopRequestedRef = useRef(false);
  const revisionsByIdRef = useRef<Record<string, number>>({});
  const workspaceBudgetRef = useRef<WorkspaceBudgetWindow>(
    loadWorkspaceBudgetWindow(activeWorkspaceId),
  );
  const previousAgentIdRef = useRef<string>(selectedAgentId);

  const selectedAgent = useMemo(() => agents.find((a) => a.id === selectedAgentId) || null, [agents, selectedAgentId]);
  const selectedModelId = selectedAgent ? (selectedAgentModels[selectedAgent.id] ?? '') : '';
  const activeScope = resolveWorkspaceAgentScope({
    workspaceId: activeWorkspaceId,
    agentId: selectedAgentId,
    grantedScopesByWorkspace: aiStore.grantedScopesByWorkspace,
    grantedScopesByWorkspaceAndAgent: aiStore.grantedScopesByWorkspaceAndAgent,
  });
  const isScopeGranted = Boolean(activeScope);
  const isUnisolatedOptedIn = Boolean(selectedAgent?.kind === 'cli' && aiStore.acknowledgedUnisolatedAgents[selectedAgent.id]);
  const { data: models = [], error: modelLoadingError, isLoading: isLoadingModels } = useLocalAiAgentModels(selectedAgent, dialogs.connect);
  const composerState = getRequestAssistantComposerState(Boolean(selectedAgent), status.sending, Boolean(pendingDuplicateRequest));
  const isPanelVisible = isRequestAssistantPanelVisible(dialogs.open, dialogs.connect, dialogs.clear);

  const securityHandlers = createControllerSecurityHandlers({
    activeWorkspaceId,
    activeRequest,
    selectedAgentId: selectedAgent?.id ?? null,
    security,
    setSecurity,
    pendingDuplicateRequest,
    setPendingDuplicateRequest,
    setDialogs,
    setStatus,
    sessionRef,
    stopRequestedRef,
    revisionsByIdRef,
    grantScopeInStore: aiStore.grantWorkspaceScope,
    revokeScopeInStore: aiStore.revokeWorkspaceScope,
    appendMessage,
  });
  const { invalidateAllPendingDecisions, revokeActiveSessionAndDecisions } =
    securityHandlers;

  const appendUndoEntries = (entries: UndoEntry[]) =>
    setSecurity((s) => ({ ...s, undoEntries: [...entries, ...s.undoEntries] }));
  const handleBlockedAction = (action: BlockedAction) =>
    setSecurity((s) => ({ ...s, blockedAction: action }));
  const externalMcpBridge = useExternalMcpBridge({
    activeWorkspaceId,
    activeObjectId: activeRequest?.id ?? null,
    revisionsByIdRef,
    onUndoEntries: appendUndoEntries,
    onBlockedAction: handleBlockedAction,
  });

  const revokeOnSwitchRef = useRef(revokeActiveSessionAndDecisions);
  revokeOnSwitchRef.current = revokeActiveSessionAndDecisions;

  useEffect(() => {
    workspaceBudgetRef.current = loadWorkspaceBudgetWindow(activeWorkspaceId);
    setSecurity((s) => ({
      ...s,
      pendingDecisions: s.pendingDecisions.map((d) =>
        invalidatePendingDecision(d, 'workspace-switched'),
      ),
    }));
    setPendingDuplicateRequest(null);
    revokeOnSwitchRef.current();
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (previousAgentIdRef.current === selectedAgentId) return;
    previousAgentIdRef.current = selectedAgentId;
    revokeOnSwitchRef.current();
  }, [selectedAgentId]);

  const handleSelectedAgentIdChange = (nextAgentId: string) => {
    if (nextAgentId !== selectedAgentId) {
      previousAgentIdRef.current = nextAgentId;
      revokeActiveSessionAndDecisions();
    }
    setSelectedAgentId(nextAgentId);
  };

  const handleDiscoverAgents = async () => {
    setStatus((s) => ({ ...s, connecting: true, error: null }));
    try {
      const res = await discoverLocalAgentsForController(selectedAgentId);
      setAgents(res.agents);
      if (res.clearSelectedAgent) handleSelectedAgentIdChange('');
    } catch (error) {
      setStatus((s) => ({
        ...s,
        error:
          error instanceof Error ? error.message : 'Failed to discover agents.',
      }));
    } finally {
      setStatus((s) => ({ ...s, connecting: false }));
    }
  };

  useEffect(() => {
    if (
      dialogs.open &&
      (messages.length > 0 ||
        security.blockedAction !== null ||
        security.secretFindings.length > 0)
    ) {
      chatEndRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [
    dialogs.open,
    messages.length,
    security.blockedAction,
    security.secretFindings.length,
  ]);

  useEffect(() => {
    if (!dialogs.open && !dialogs.connect && !dialogs.clear) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (dialogs.clear) return setDialogs((d) => ({ ...d, clear: false }));
      if (dialogs.connect) return setDialogs((d) => ({ ...d, connect: false }));
      setDialogs((d) => ({ ...d, open: false }));
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [dialogs.clear, dialogs.connect, dialogs.open]);

  useEffect(() => {
    if (
      selectedAgent &&
      selectedModelId &&
      models.length > 0 &&
      !models.some((m) => m.id === selectedModelId)
    ) {
      setSelectedAgentModel(selectedAgent.id, '');
    }
  }, [models, selectedAgent, selectedModelId, setSelectedAgentModel]);

  const handleClearChatHistory = () => {
    clearChatHistory();
    invalidateAllPendingDecisions('cleared');
    setDialogs((d) => ({ ...d, clear: false }));
    toast({
      title: 'Chat history cleared',
      description: 'Your local assistant conversation was removed.',
      type: 'success',
    });
  };

  const handleSelectAgent = (agentId: string) => {
    const agent = agents.find((candidate) => candidate.id === agentId);
    if (!agent) return;
    handleSelectedAgentIdChange(agentId);
    setDialogs((d) => ({ ...d, connect: false }));
    appendMessage(
      createAssistantChatMessage(
        'system',
        `${agent.name} is connected and ready.`,
      ),
    );
  };

  const handleSend = async () => {
    const userMessage = composerValue.trim();
    if (!userMessage || !selectedAgent) return;

    const prereq = validateSendPrerequisites({
      userMessage,
      selectedAgent,
      activeWorkspaceId,
      isScopeGranted,
      isUnisolatedOptedIn,
    });
    if (!prereq.ok) {
      setSecurity((s) => ({
        ...s,
        ...(prereq.secretFindings
          ? { secretFindings: prereq.secretFindings }
          : {}),
        ...(prereq.blockedAction
          ? { blockedAction: prereq.blockedAction }
          : {}),
      }));
      return;
    }

    const pendingMessage = createAssistantChatMessage(
      'system',
      ASSISTANT_WORKING_MESSAGE,
      true,
    );
    setComposerValue('');
    setStatus((s) => ({ ...s, sending: true }));
    stopRequestedRef.current = false;
    setSecurity((s) => ({ ...s, secretFindings: [], blockedAction: null }));
    appendMessage(createAssistantChatMessage('user', userMessage));
    appendMessage(pendingMessage);

    try {
      const turnRes = await runMcpTurnWithMessages({
        agent: selectedAgent,
        workspaceId: activeWorkspaceId,
        model: selectedModelId || undefined,
        isUnisolatedOptedIn,
        capabilities: activeScope?.capabilities ?? [],
        prompt: userMessage,
        activeObjectId: activeRequest?.id ?? null,
        revisionsById: revisionsByIdRef.current,
        workspaceBudget: workspaceBudgetRef.current,
        isStopRequested: () => stopRequestedRef.current,
        onSessionStarted: (session) => {
          sessionRef.current = session;
        },
        onUndoEntries: appendUndoEntries,
        onBlockedAction: handleBlockedAction,
      });
      workspaceBudgetRef.current = turnRes.workspaceBudget;
      saveWorkspaceBudgetWindow(turnRes.workspaceBudget);
      removeMessage(pendingMessage.id);
      if (turnRes.replyMessage) appendMessage(turnRes.replyMessage);
      if (turnRes.errorMessage) {
        toast({
          title: 'Agent response failed',
          description: turnRes.errorMessage,
          type: 'error',
        });
      }
    } finally {
      setStatus((s) => ({ ...s, sending: false }));
    }
  };

  const openConnectTab = (tab: LocalAgentConnectTab, discover: boolean) => {
    setConnectDialogTab(tab);
    setDialogs((d) => ({ ...d, connect: true }));
    if (discover) void handleDiscoverAgents();
  };

  return {
    agents,
    blockedAction: security.blockedAction,
    chatEndRef,
    clearSecretPreflightFindings: () =>
      setSecurity((s) => ({ ...s, secretFindings: [] })),
    composerState,
    composerValue,
    connectDialogTab,
    connectionError: status.error,
    dismissBlockedAction: () =>
      setSecurity((s) => ({ ...s, blockedAction: null })),
    dismissUndoConflicts: () =>
      setSecurity((s) => ({ ...s, undoConflicts: [] })),
    externalMcpBridge,
    grantWorkspaceScope: securityHandlers.grantWorkspaceScope,
    handleClearChatHistory,
    handleClose: () => setDialogs((d) => ({ ...d, open: false })),
    handleCreateDuplicateRequest: securityHandlers.handleCreateDuplicateRequest,
    handleDispatchShortcut: (shortcut: UserShortcut, isUserGesture: boolean) =>
      dispatchUserShortcut(shortcut, isUserGesture),
    handleOpenAssistant: () => {
      setDialogs((d) => ({ ...d, open: true }));
      void handleDiscoverAgents();
    },
    handleOpenConnectDialog: () => openConnectTab('local-agents', true),
    handleOpenExternalMcpTab: () => openConnectTab('external-mcp', false),
    handleSelectAgent,
    handleSend,
    handleStop: securityHandlers.handleStop,
    handleUndo: securityHandlers.handleUndo,
    handleUpdateDuplicateRequest: securityHandlers.handleUpdateDuplicateRequest,
    isClearHistoryDialogOpen: dialogs.clear,
    isConnectDialogOpen: dialogs.connect,
    isConnecting: status.connecting,
    isLoadingModels,
    isOpen: dialogs.open,
    isPanelVisible,
    isScopeGranted,
    isSending: status.sending,
    isStopping: status.stopping,
    messages,
    modelLoadingError:
      modelLoadingError instanceof Error ? modelLoadingError : null,
    models,
    pendingDecisions: security.pendingDecisions,
    pendingDuplicateRequest,
    revokeWorkspaceScope: securityHandlers.revokeWorkspaceScope,
    secretPreflightFindings: security.secretFindings,
    selectedAgent,
    selectedAgentId,
    selectedModelId,
    setComposerValue,
    setConnectDialogTab,
    setIsClearHistoryDialogOpen: (clear) =>
      setDialogs((d) => ({ ...d, clear })),
    setIsConnectDialogOpen: (connect) => setDialogs((d) => ({ ...d, connect })),
    setSelectedAgentId: handleSelectedAgentIdChange,
    setSelectedAgentModel,
    undoConflicts: security.undoConflicts,
    undoEntries: security.undoEntries,
  };
}
