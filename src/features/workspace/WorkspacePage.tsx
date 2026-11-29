import type React from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useCredentialBindingStore,
  useEnvironmentStore,
  useRpcStore,
  useWorkspaceStore,
} from '../../store';
import {
  ActiveRequestWorkspace,
  CollectionsPanel,
  EnvironmentDialog,
  RequestAssistantChat,
  TabsHeader,
  UnlockSensitiveDialog,
  WorkspaceDialogs,
  WorkspaceEmptyState,
} from './components';
import {
  type CredentialEndpointSummary,
  CredentialReviewDialog,
} from './components/request/assistant';
import { isRestMethod } from './constants';
import {
  useAutoCollapseSidebar,
  useAutoLoadAbi,
  useRequestRunner,
  useUnsavedChangesWarning,
  useWorkspacePublicClient,
} from './hooks';
import type { RequestItem } from './types';
import {
  createAssistantSideEffectContext,
  createUserSideEffectContext,
} from './utils/assistant/contracts';
import { getRequestIsDirty } from './utils/requestDirty';
import { resolveRequestForExecution } from './utils/resolvedRequest';

export const WorkspacePage: React.FC = () => {
  // Global hooks
  useAutoCollapseSidebar();
  useUnsavedChangesWarning();

  // Store bindings
  const {
    collections,
    tabs,
    activeTabId,
    drafts,
    collectionsPanelCollapsed,
    lastMutationOriginById,
    addNewTab,
    updateActiveRequest,
    initializeDraft,
    setCollectionsPanelCollapsed,
  } = useWorkspaceStore();

  const hasMigratedCredentialsRef = useRef(false);
  useEffect(() => {
    if (hasMigratedCredentialsRef.current) return;
    hasMigratedCredentialsRef.current = true;
    const bindingStore = useCredentialBindingStore.getState();
    if (bindingStore.migratedFromVersion !== null) return;

    const wsState = useWorkspaceStore.getState();
    const envState = useEnvironmentStore.getState();
    const rpcState = useRpcStore.getState();
    const activeWorkspace = wsState.workspaces.find(
      (w) => w.id === wsState.activeWorkspaceId,
    );
    const activeEnv = envState.environments.find(
      (e) => e.id === envState.activeEnvironmentId,
    );
    const activeVariables = activeEnv ? activeEnv.variables : [];
    const originKind =
      activeWorkspace?.kind === 'github' ? 'github-pull' : 'local-manual';

    const seenIds = new Set<string>();
    const requests: RequestItem[] = [];
    for (const col of wsState.collections) {
      for (const req of col.requests) {
        if (!seenIds.has(req.id)) {
          seenIds.add(req.id);
          requests.push(wsState.drafts[req.id] ?? req);
        }
      }
    }
    for (const draft of Object.values(wsState.drafts)) {
      if (!seenIds.has(draft.id)) {
        seenIds.add(draft.id);
        requests.push(draft);
      }
    }

    const candidates = requests.map((request) => {
      const { boundSlots } = resolveRequestForExecution(
        request,
        activeVariables,
      );
      const customRpcUrl = request.customRpcId
        ? rpcState.customRpcs.find((r) => r.id === request.customRpcId)?.url
        : undefined;
      return {
        workspaceId: wsState.activeWorkspaceId,
        request,
        protectedSlots: boundSlots,
        customRpcUrl,
        originKind,
      } as const;
    });

    bindingStore.migrateLegacyRequests(candidates);
  }, []);

  // Auto-initialize draft on mount or activeTabId change
  useEffect(() => {
    if (activeTabId && !drafts[activeTabId]) {
      initializeDraft(activeTabId);
    }
  }, [activeTabId, drafts, initializeDraft]);

  // Find active request (prioritize drafts)
  const activeRequest = useMemo(() => {
    if (drafts[activeTabId]) return drafts[activeTabId];

    for (const col of collections) {
      const req = col.requests.find((r) => r.id === activeTabId);
      if (req) return req;
    }
    return null;
  }, [collections, activeTabId, drafts]);

  // Helper to determine if current tab is dirty
  const activeTabIsDirty = useMemo(() => {
    const draft = drafts[activeTabId];
    let original: RequestItem | undefined;
    for (const col of collections) {
      const found = col.requests.find((r) => r.id === activeTabId);
      if (found) {
        original = found;
        break;
      }
    }
    return getRequestIsDirty(draft, original);
  }, [collections, activeTabId, drafts]);

  const activeMutationOrigin =
    (activeTabId && lastMutationOriginById?.[activeTabId]) || 'user';
  const sideEffectContext = useMemo(
    () =>
      activeMutationOrigin === 'assistant'
        ? createAssistantSideEffectContext()
        : createUserSideEffectContext(),
    [activeMutationOrigin],
  );

  // Load ABI hook
  useAutoLoadAbi(activeRequest, activeTabId, sideEffectContext);

  const handleUserUpdateActiveRequest = useCallback(
    (fields: Partial<RequestItem>) => {
      if (activeTabId) {
        useWorkspaceStore.setState((current) => ({
          lastMutationOriginById: {
            ...current.lastMutationOriginById,
            [activeTabId]: 'user',
          },
        }));
      }
      updateActiveRequest(fields);
    },
    [activeTabId, updateActiveRequest],
  );

  // Public client hook
  const publicClient = useWorkspacePublicClient(activeRequest);

  // Request execution hook
  const {
    isLoading,
    selectedColId,
    unlockDialogOpen,
    pendingCredentialReview,
    setUnlockDialogOpen,
    setSelectedColId,
    dismissCredentialReview,
    approvePendingCredentialReview,
    handleTargetPaste,
    handleSaveActiveRequest,
    handleRunRequest,
    handleSimulateRequest,
  } = useRequestRunner(activeRequest, activeTabId, publicClient);

  const reviewEndpointSummary =
    useMemo((): CredentialEndpointSummary | null => {
      if (!pendingCredentialReview) return null;
      try {
        const url = new URL(pendingCredentialReview.target);
        const scheme = url.protocol.replace(/:$/, '') || 'https';
        const port = url.port || (scheme === 'http' ? '80' : '443');
        return {
          origin:
            url.hostname ||
            pendingCredentialReview.approvedOrigin ||
            pendingCredentialReview.target,
          scheme,
          port,
        };
      } catch {
        return {
          origin:
            pendingCredentialReview.approvedOrigin ||
            pendingCredentialReview.target,
          scheme: 'https',
          port: '443',
        };
      }
    }, [pendingCredentialReview]);

  const validTabs = useMemo(() => {
    return tabs.filter((tabId) => {
      if (drafts[tabId]) return true;
      for (const col of collections) {
        if (col.requests.some((r) => r.id === tabId)) return true;
      }
      return false;
    });
  }, [tabs, drafts, collections]);

  return (
    <div className="flex flex-1 w-full min-h-0 h-full overflow-hidden bg-background text-foreground relative">
      {/* LEFT Sidebar Panel */}
      {!collectionsPanelCollapsed && (
        <>
          <div
            className="md:hidden fixed inset-0 bg-black/40 backdrop-blur-sm z-30 transition-opacity"
            onClick={() => setCollectionsPanelCollapsed(true)}
          />
          <CollectionsPanel />
        </>
      )}

      {/* RIGHT Workspace Details */}
      <main className="flex-grow flex flex-col min-h-0 min-w-0 bg-background">
        {validTabs.length === 0 ? (
          <WorkspaceEmptyState onNewRequest={addNewTab} />
        ) : (
          <div className="flex-1 flex flex-col min-h-0 min-w-0">
            <TabsHeader />

            {activeRequest && (
              <ActiveRequestWorkspace
                activeRequest={activeRequest}
                activeTabId={activeTabId}
                activeTabIsDirty={activeTabIsDirty}
                collections={collections}
                isLoading={isLoading}
                selectedColId={selectedColId}
                onRunRequest={handleRunRequest}
                onSimulateRequest={handleSimulateRequest}
                onSave={handleSaveActiveRequest}
                onSelectedCollectionChange={setSelectedColId}
                onTargetPaste={handleTargetPaste}
                onUpdateActiveRequest={handleUserUpdateActiveRequest}
              />
            )}
          </div>
        )}
      </main>

      <RequestAssistantChat
        activeRequest={activeRequest}
        launcherLabel="AI Assistant"
        launcherClassName="absolute bottom-4 right-4 z-[55] shadow-xl shadow-primary-500/25 ring-2 ring-background"
      />

      <WorkspaceDialogs />
      <EnvironmentDialog />

      <UnlockSensitiveDialog
        isOpen={unlockDialogOpen}
        onClose={() => setUnlockDialogOpen(false)}
        onUnlockSuccess={() => {
          setTimeout(() => {
            void handleRunRequest();
          }, 100);
        }}
      />

      {pendingCredentialReview && reviewEndpointSummary && (
        <CredentialReviewDialog
          isOpen
          previousEndpoint={null}
          newEndpoint={reviewEndpointSummary}
          method={pendingCredentialReview.requestType}
          credentialSlot={pendingCredentialReview.missingSlots.join(', ')}
          maskedVariableRef={pendingCredentialReview.reason}
          web3Context={
            !isRestMethod(pendingCredentialReview.requestType)
              ? {
                  network: pendingCredentialReview.approvedNetworkOrRpc,
                  contractOrRecipient: pendingCredentialReview.target,
                }
              : undefined
          }
          onCancel={dismissCredentialReview}
          onAllow={approvePendingCredentialReview}
        />
      )}
    </div>
  );
};
