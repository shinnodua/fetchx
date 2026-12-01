import { useMemo } from 'react';
import { ChatIcon } from '../../../../assets/svgs';
import { Button, Dialog } from '../../../../components';
import { isDesktopApp } from '../../../../services/platform';
import {
  useAiAssistantStore,
  useEnvironmentStore,
  useWorkspaceStore,
} from '../../../../store';
import { cn } from '../../../../utils/cn';
import { useRequestAssistantController } from '../../hooks';
import type { RequestItem } from '../../types';
import type { UserShortcut } from '../../utils/assistant';
import {
  getLocalAgentQualificationView,
  LocalAgentConnectionDialog,
  type LocalAgentQualification,
} from './LocalAgentConnectionDialog';
import {
  isRequestAssistantWorkingMessage,
  RequestAssistantPanel,
  requestAssistantManageButtonClassName,
  requestAssistantMessageClassName,
  requestAssistantPanelClassName,
  requestAssistantPanelMotion,
} from './RequestAssistantPanel';

interface RequestAssistantChatProps {
  activeRequest: RequestItem | null;
  launcherClassName?: string;
  launcherLabel?: string;
}

export const shouldScrollRequestAssistantChatToEnd = (
  isOpen: boolean,
  messageCount: number,
) => isOpen && messageCount > 0;

export function RequestAssistantChat({
  activeRequest,
  launcherClassName,
  launcherLabel,
}: RequestAssistantChatProps) {
  const controller = useRequestAssistantController(activeRequest);
  const {
    agents,
    connectDialogTab,
    connectionError,
    externalMcpBridge,
    handleClearChatHistory,
    handleOpenConnectDialog,
    handleSelectAgent,
    isClearHistoryDialogOpen,
    isConnectDialogOpen,
    isConnecting,
    isLoadingModels,
    modelLoadingError,
    models,
    selectedAgent,
    selectedAgentId,
    selectedModelId,
    setConnectDialogTab,
    setIsClearHistoryDialogOpen,
    setIsConnectDialogOpen,
    setSelectedAgentModel,
  } = controller;

  const { activeWorkspaceId, collections, drafts, workspaces } =
    useWorkspaceStore();
  const {
    acknowledgedUnisolatedAgents,
    acknowledgeUnisolatedAgent,
    revokeUnisolatedAgent,
  } = useAiAssistantStore();
  const activeWorkspaceName =
    workspaces.find((w) => w.id === activeWorkspaceId)?.name ??
    'Local Workspace';
  const knownObjectIds = useMemo(
    () =>
      new Set<string>([
        ...Object.keys(drafts),
        ...collections.flatMap((c) => c.requests.map((r) => r.id)),
      ]),
    [collections, drafts],
  );

  const handleShortcutClick = (shortcut: UserShortcut) => {
    const result = controller.handleDispatchShortcut(shortcut, true);
    if (!result.allowed) return;
    if (shortcut.destination === 'environment-manager') {
      useEnvironmentStore.getState().setManageEnvOpen(true);
    } else if (shortcut.destination === 'agent-manager') {
      handleOpenConnectDialog();
    } else if (shortcut.destination === 'workspace-manager') {
      const gate = document.querySelector<HTMLElement>(
        '[data-testid="assistant-scope-grant-gate"]',
      );
      gate?.scrollIntoView({ block: 'nearest' });
      gate?.querySelector<HTMLButtonElement>('button')?.focus();
    } else if (
      shortcut.destination === 'request-review' &&
      shortcut.targetObjectId
    ) {
      useWorkspaceStore.getState().openTab(shortcut.targetObjectId);
    }
  };

  const qualificationByAgentId = useMemo(() => {
    const map: Record<string, LocalAgentQualification> = {};
    for (const agent of agents) {
      if (
        agent.qualified !== undefined ||
        agent.isolationLabel !== undefined ||
        agent.unavailableReason !== undefined
      ) {
        const fallback = getLocalAgentQualificationView(agent);
        map[agent.id] = {
          qualified: agent.qualified ?? fallback.qualified,
          requiresOptIn: agent.requiresOptIn ?? fallback.requiresOptIn,
          isolationLabel: agent.isolationLabel ?? fallback.isolationLabel,
          unavailableReason:
            agent.unavailableReason ?? fallback.unavailableReason,
          destinationLabel: fallback.destinationLabel,
        };
      }
    }
    return map;
  }, [agents]);

  return (
    <>
      <Button
        type="button"
        variant={launcherLabel ? 'primary' : 'ghost'}
        size="sm"
        onClick={controller.handleOpenAssistant}
        className={cn(
          launcherLabel
            ? 'h-11 w-auto cursor-pointer gap-2 rounded-xl px-5 text-sm font-semibold'
            : 'h-8 w-8 cursor-pointer rounded-lg p-0 text-foreground/60 hover:bg-background hover:text-foreground',
          launcherClassName,
        )}
        title="Open request assistant"
      >
        <ChatIcon
          title="Open request assistant"
          className="h-[18px] w-[18px]"
        />
        {launcherLabel && <span>{launcherLabel}</span>}
      </Button>
      <RequestAssistantPanel
        controller={controller}
        activeWorkspaceId={activeWorkspaceId}
        activeWorkspaceName={activeWorkspaceName}
        knownObjectIds={knownObjectIds}
        onShortcutClick={handleShortcutClick}
      />
      <LocalAgentConnectionDialog
        acknowledgedUnisolatedAgents={acknowledgedUnisolatedAgents}
        activeTab={connectDialogTab}
        agents={agents}
        error={connectionError}
        externalMcpBridge={{
          bridgeStatus: externalMcpBridge.bridgeStatus,
          bridgeError: externalMcpBridge.bridgeError,
          isTogglingBridge: externalMcpBridge.isTogglingBridge,
          isRotatingToken: externalMcpBridge.isRotatingToken,
          tokenRotatedNotice: externalMcpBridge.tokenRotatedNotice,
          onEnableBridge: () => {
            void externalMcpBridge.enableBridge();
          },
          onDisableBridge: () => {
            void externalMcpBridge.disableBridge();
          },
          onRotateToken: () => {
            void externalMcpBridge.rotateToken();
          },
        }}
        isDesktop={isDesktopApp()}
        isDiscovering={isConnecting}
        isOpen={isConnectDialogOpen}
        isLoadingModels={isLoadingModels}
        modelError={modelLoadingError?.message ?? null}
        models={models}
        qualificationByAgentId={qualificationByAgentId}
        selectedAgentId={selectedAgentId}
        selectedModelId={selectedModelId}
        onClose={() => setIsConnectDialogOpen(false)}
        onConnect={handleSelectAgent}
        onModelChange={(modelId) => {
          if (selectedAgent) setSelectedAgentModel(selectedAgent.id, modelId);
        }}
        onRefresh={() => handleOpenConnectDialog()}
        onTabChange={setConnectDialogTab}
        onToggleUnisolatedOptIn={(agentId, acknowledged) => {
          if (acknowledged) {
            acknowledgeUnisolatedAgent(agentId);
          } else {
            revokeUnisolatedAgent(agentId);
          }
        }}
      />
      <Dialog
        isOpen={isClearHistoryDialogOpen}
        onClose={() => setIsClearHistoryDialogOpen(false)}
        title="Clear chat history?"
        description="This removes the assistant conversation stored on this device. It does not remove requests, collections, or your connected agent."
      >
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setIsClearHistoryDialogOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleClearChatHistory}
          >
            Clear history
          </Button>
        </div>
      </Dialog>
    </>
  );
}

export {
  isRequestAssistantWorkingMessage,
  requestAssistantManageButtonClassName,
  requestAssistantMessageClassName,
  requestAssistantPanelClassName,
  requestAssistantPanelMotion,
};
