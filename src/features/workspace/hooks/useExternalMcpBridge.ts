import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  disableExternalMcpBridge,
  type ExternalMcpBridgeStatus,
  type ExternalMcpToolCallEvent,
  enableExternalMcpBridge,
  getExternalMcpBridgeStatus,
  isDesktopApp,
  listenExternalMcpToolCall,
  rotateExternalMcpBridgeToken,
  type SubmitExternalMcpToolResultInput,
  submitExternalMcpToolResult,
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

function revokeExternalScopeEverywhere(activeWorkspaceId: string) {
  const store = useAiAssistantStore.getState();
  const suffix = `:${EXTERNAL_MCP_AGENT_ID}`;
  const wsIds = new Set([
    activeWorkspaceId,
    ...Object.keys(store.grantedScopesByWorkspace),
  ]);
  for (const key of Object.keys(store.grantedScopesByWorkspaceAndAgent)) {
    if (key.endsWith(suffix)) wsIds.add(key.slice(0, -suffix.length));
  }
  for (const wsId of wsIds)
    store.revokeWorkspaceScope(wsId, EXTERNAL_MCP_AGENT_ID);
}

const DEFAULT_BRIDGE_STATUS: ExternalMcpBridgeStatus = {
  enabled: false,
  port: null,
  endpointUrl: null,
  token: null,
  mcpBridgeConfigPath: null,
  fetchxMcpCommandPath: null,
  lastError: null,
  epoch: 0,
  protocolVersion: '2025-11-25',
};

export interface ExternalMcpActivity {
  id: string;
  workspaceId: string;
  toolName: string;
  safeMessage: string;
  objectId: string | null;
  mutationCount: number;
  timestampMs: number;
}

export interface ExternalMcpBridgePlatform {
  isDesktop: () => boolean;
  getStatus: () => Promise<ExternalMcpBridgeStatus>;
  enable: () => Promise<ExternalMcpBridgeStatus>;
  disable: () => Promise<ExternalMcpBridgeStatus>;
  rotateToken: () => Promise<ExternalMcpBridgeStatus>;
  submitToolResult: (input: SubmitExternalMcpToolResultInput) => Promise<void>;
  listenToolCall: (
    handler: (event: ExternalMcpToolCallEvent) => void,
  ) => Promise<() => void>;
}

const DEFAULT_PLATFORM: ExternalMcpBridgePlatform = {
  isDesktop: isDesktopApp,
  getStatus: getExternalMcpBridgeStatus,
  enable: enableExternalMcpBridge,
  disable: disableExternalMcpBridge,
  rotateToken: rotateExternalMcpBridgeToken,
  submitToolResult: submitExternalMcpToolResult,
  listenToolCall: listenExternalMcpToolCall,
};

function extractSafeObjectId(
  content: unknown,
  undoEntries: readonly UndoEntry[],
): string | null {
  if (content && typeof content === 'object' && !Array.isArray(content)) {
    const record = content as Record<string, unknown>;
    for (const key of ['requestId', 'collectionId', 'objectId', 'id']) {
      if (typeof record[key] === 'string' && record[key].trim())
        return record[key];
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
    if (typeof record.name === 'string' && record.name.trim())
      return `"${record.name.trim()}"`;
    if (typeof record.message === 'string' && record.message.trim())
      return record.message.trim();
    if (typeof record.error === 'string' && record.error.trim())
      return record.error.trim();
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

export interface UseExternalMcpBridgeResult {
  bridgeStatus: ExternalMcpBridgeStatus;
  bridgeError: string | null;
  isTogglingBridge: boolean;
  isRotatingToken: boolean;
  tokenRotatedNotice: boolean;
  lastExternalActivity: ExternalMcpActivity | null;
  enableBridge: () => Promise<void>;
  disableBridge: () => Promise<void>;
  rotateToken: () => Promise<void>;
  dismissExternalActivity: () => void;
}

export function useExternalMcpBridge(params: {
  activeWorkspaceId: string;
  activeObjectId: string | null;
  revisionsByIdRef: MutableRefObject<Record<string, number>>;
  onUndoEntries: (entries: UndoEntry[]) => void;
  onBlockedAction?: (action: BlockedAction) => void;
  platform?: ExternalMcpBridgePlatform;
}): UseExternalMcpBridgeResult {
  const {
    activeWorkspaceId,
    activeObjectId,
    revisionsByIdRef,
    onUndoEntries,
    onBlockedAction,
    platform = DEFAULT_PLATFORM,
  } = params;

  const [bridgeStatus, setBridgeStatus] = useState<ExternalMcpBridgeStatus>(
    DEFAULT_BRIDGE_STATUS,
  );
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [isTogglingBridge, setIsTogglingBridge] = useState(false);
  const [isRotatingToken, setIsRotatingToken] = useState(false);
  const [tokenRotatedNotice, setTokenRotatedNotice] = useState(false);
  const [lastExternalActivity, setLastExternalActivity] =
    useState<ExternalMcpActivity | null>(null);

  const latestRef = useRef({
    activeWorkspaceId,
    activeObjectId,
    bridgeEpoch: bridgeStatus.epoch,
    protocolVersion: bridgeStatus.protocolVersion,
    onUndoEntries,
    onBlockedAction,
  });
  latestRef.current = {
    activeWorkspaceId,
    activeObjectId,
    bridgeEpoch: bridgeStatus.epoch,
    protocolVersion: bridgeStatus.protocolVersion,
    onUndoEntries,
    onBlockedAction,
  };

  useEffect(() => {
    setLastExternalActivity((prev) =>
      prev && prev.workspaceId !== activeWorkspaceId ? null : prev,
    );
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!platform.isDesktop()) return;
    let active = true;
    void platform
      .getStatus()
      .then((status) => {
        if (active) setBridgeStatus(status);
      })
      .catch((error) => {
        if (active)
          setBridgeError(
            error instanceof Error
              ? error.message
              : 'Failed to load External MCP Bridge status.',
          );
      });
    return () => {
      active = false;
    };
  }, [platform]);

  useEffect(() => {
    if (!platform.isDesktop() || !bridgeStatus.enabled) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;

    void platform
      .listenToolCall((event) => {
        const snapshot = latestRef.current;
        void processExternalMcpToolCall({
          event,
          bridgeEpoch: snapshot.bridgeEpoch,
          protocolVersion: snapshot.protocolVersion,
          activeWorkspaceId: snapshot.activeWorkspaceId,
          activeObjectId: snapshot.activeObjectId,
          revisionsById: revisionsByIdRef.current,
          submitToolResult: platform.submitToolResult,
          onUndoEntries: snapshot.onUndoEntries,
          onBlockedAction: snapshot.onBlockedAction,
          onActivity: setLastExternalActivity,
        }).catch(() => undefined);
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [bridgeStatus.enabled, platform, revisionsByIdRef]);

  const runBridgeMutation = useCallback(
    async (
      mode: 'enable' | 'disable' | 'rotate',
      action: () => Promise<ExternalMcpBridgeStatus>,
      fallbackError: string,
    ) => {
      const setBusy =
        mode === 'rotate' ? setIsRotatingToken : setIsTogglingBridge;
      setBusy(true);
      setBridgeError(null);
      if (mode !== 'rotate') setTokenRotatedNotice(false);
      try {
        const next = await action();
        const store = useAiAssistantStore.getState();
        if (mode === 'enable')
          store.grantWorkspaceScope(
            latestRef.current.activeWorkspaceId,
            EXTERNAL_MCP_AGENT_ID,
          );
        if (mode === 'disable') {
          revokeExternalScopeEverywhere(latestRef.current.activeWorkspaceId);
        }
        setBridgeStatus(next);
        if (mode === 'rotate') setTokenRotatedNotice(true);
      } catch (error) {
        setBridgeError(error instanceof Error ? error.message : fallbackError);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const enableBridge = useCallback(
    () =>
      runBridgeMutation(
        'enable',
        platform.enable,
        'Failed to enable External MCP Bridge.',
      ),
    [platform, runBridgeMutation],
  );
  const disableBridge = useCallback(
    () =>
      runBridgeMutation(
        'disable',
        platform.disable,
        'Failed to disable External MCP Bridge.',
      ),
    [platform, runBridgeMutation],
  );
  const rotateToken = useCallback(
    () =>
      runBridgeMutation(
        'rotate',
        platform.rotateToken,
        'Failed to rotate Bearer token.',
      ),
    [platform, runBridgeMutation],
  );

  return {
    bridgeStatus,
    bridgeError,
    isTogglingBridge,
    isRotatingToken,
    tokenRotatedNotice,
    lastExternalActivity,
    enableBridge,
    disableBridge,
    rotateToken,
    dismissExternalActivity: useCallback(
      () => setLastExternalActivity(null),
      [],
    ),
  };
}
