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
import { useAiAssistantStore } from '../../../store';
import type { BlockedAction, UndoEntry } from '../utils/assistant';
import {
  EXTERNAL_MCP_AGENT_ID,
  type ExternalMcpActivity,
  processExternalMcpToolCall,
  revokeExternalScopeEverywhere,
} from './externalMcpToolCall';

export {
  EXTERNAL_MCP_AGENT_ID,
  type ExternalMcpActivity,
  processExternalMcpToolCall,
};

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
        if (active) {
          setBridgeError(
            error instanceof Error
              ? error.message
              : 'Failed to load External MCP Bridge status.',
          );
        }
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
        if (mode === 'enable') {
          store.grantWorkspaceScope(
            latestRef.current.activeWorkspaceId,
            EXTERNAL_MCP_AGENT_ID,
          );
        }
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
