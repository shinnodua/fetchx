import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CloseIcon, SpinnerIcon } from '../../../../assets/svgs';
import { Badge, Button, Select, Textarea } from '../../../../components';
import {
  type AiAssistantChatMessage,
  useEnvironmentStore,
  useWorkspaceStore,
} from '../../../../store';
import { cn } from '../../../../utils/cn';
import type { RequestAssistantController } from '../../hooks/requestAssistantControllerTypes';
import {
  toTaskSummaryCompletedItem,
  type UserShortcut,
} from '../../utils/assistant';
import {
  BlockedActionCard,
  DuplicatePickerCard,
  ScopeGrantBanner,
  SecretPreflightBanner,
  StepProgressCard,
  TaskSummaryCard,
} from './assistant';
import { ExternalMcpActivityCard } from './ExternalMcpBridgeTab';
import { getLocalAgentQualificationView } from './LocalAgentConnectionDialog';

export const requestAssistantMessageClassName =
  'max-w-[88%] break-words rounded-2xl px-3 py-2 text-sm leading-6';

export const requestAssistantPanelClassName =
  'fixed bottom-20 right-5 z-[60] flex h-[min(680px,calc(100dvh-7rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-primary-200/80 bg-primary-50/80 shadow-2xl shadow-primary-900/20 backdrop-blur-xl dark:border-primary-800/80 dark:bg-primary-900/25';

export const requestAssistantManageButtonClassName =
  'h-8 shrink-0 border border-foreground/10';

export const requestAssistantPanelMotion = {
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.96, y: 12 },
  initial: { opacity: 0, scale: 0.96, y: 12 },
};

const workingMessageContent =
  'Working on your request. This can take a moment.';

export const isRequestAssistantWorkingMessage = (
  message: AiAssistantChatMessage,
) => message.role === 'system' && message.content === workingMessageContent;

interface RequestAssistantPanelProps {
  controller: RequestAssistantController;
  activeWorkspaceId: string;
  activeWorkspaceName: string;
  knownObjectIds: ReadonlySet<string>;
  onShortcutClick: (shortcut: UserShortcut) => void;
}

export function RequestAssistantPanel({
  controller,
  activeWorkspaceId,
  activeWorkspaceName,
  knownObjectIds,
  onShortcutClick,
}: RequestAssistantPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const {
    agents, blockedAction, chatEndRef, clearSecretPreflightFindings,
    composerState, composerValue, externalMcpBridge, handleClose, handleSend,
    handleStop, handleUndo, isPanelVisible, isScopeGranted, isSending,
    isStopping, messages, pendingDuplicateRequest, secretPreflightFindings,
    selectedAgent, selectedAgentId, setComposerValue, undoConflicts, undoEntries,
  } = controller;
  const bridgeStatus = externalMcpBridge?.bridgeStatus;
  const lastExternalActivity = externalMcpBridge?.lastExternalActivity ?? null;
  const activeExternalActivity = lastExternalActivity?.workspaceId === activeWorkspaceId ? lastExternalActivity : null;
  const handleUndoLatest = () => {
    if (undoEntries[0]) handleUndo(undoEntries[0].undoId);
  };
  const agentQualification = selectedAgent
    ? getLocalAgentQualificationView(selectedAgent)
    : null;
  const isCliAgent = selectedAgent?.kind === 'cli';

  return (
    <AnimatePresence>
      {isPanelVisible && (
        <motion.div
          {...requestAssistantPanelMotion}
          transition={{
            duration: prefersReducedMotion ? 0 : 0.18,
            ease: 'easeOut',
          }}
          className={requestAssistantPanelClassName}
        >
          <div className="flex items-start justify-between gap-3 border-b border-primary-200/70 bg-primary-100/45 p-4 dark:border-primary-800/60 dark:bg-primary-900/30">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold">
                  Request Assistant
                </h2>
                <Badge variant={selectedAgent ? 'secondary' : 'ghost'}>
                  {selectedAgent ? 'Connected' : 'Offline'}
                </Badge>
                {bridgeStatus?.enabled && bridgeStatus.port && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={controller.handleOpenExternalMcpTab}
                    className="h-6 shrink-0 border border-secondary-500/30 bg-secondary-500/10 px-2 text-[11px] text-secondary-700 dark:text-secondary-300"
                    title="Manage External MCP Bridge"
                  >
                    MCP :{bridgeStatus.port}
                  </Button>
                )}
              </div>
              <p className="text-xs leading-5 text-foreground/55">
                Create requests and collections, search saved requests, or open
                one with a local agent.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => controller.setIsClearHistoryDialogOpen(true)}
                disabled={
                  messages.length === 0 ||
                  isSending ||
                  Boolean(pendingDuplicateRequest)
                }
                className="h-9 px-2 text-xs"
                title="Clear chat history"
              >
                Clear
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClose}
                className="h-9 w-9 rounded-lg border border-foreground/15 bg-foreground/[0.04] p-0 text-foreground hover:bg-foreground/10 hover:text-foreground"
                title="Close request assistant"
                aria-label="Close request assistant"
              >
                <CloseIcon
                  title="Close request assistant"
                  className="h-4 w-4"
                />
              </Button>
            </div>
          </div>

          <div className="border-b border-primary-200/70 bg-background/45 p-4 backdrop-blur-sm dark:border-primary-800/60">
            {agents.length > 0 ? (
              <div className="flex items-end gap-2">
                <Select
                  size="sm"
                  label="Agent"
                  value={selectedAgentId}
                  options={agents.map((agent) => ({
                    value: agent.id,
                    label: agent.name,
                  }))}
                  onChange={controller.setSelectedAgentId}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={controller.handleOpenConnectDialog}
                  className={requestAssistantManageButtonClassName}
                >
                  Manage
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl border border-foreground/10 bg-foreground/[0.03] p-3 text-xs leading-5 text-foreground/65">
                  Fetchx connects only to supported localhost model services. Do
                  not paste credentials or sensitive request data; a local
                  service may use the model provider configured on your device.
                </div>
                <Button
                  type="button"
                  variant="primary"
                  className="w-full"
                  onClick={controller.handleOpenConnectDialog}
                >
                  Connect Local Agent
                </Button>
              </div>
            )}
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto bg-background/35 p-4">
            {selectedAgent && (
              <ScopeGrantBanner
                workspaceName={activeWorkspaceName}
                isGranted={isScopeGranted}
                isVerifiedIsolated={
                  isCliAgent ? false : (agentQualification?.qualified ?? false)
                }
                compatibilityLabel={
                  isCliAgent
                    ? 'Unisolated CLI'
                    : (agentQualification?.isolationLabel ??
                      'Isolation unverified')
                }
                destinationLabel={
                  agentQualification?.destinationLabel ?? 'Localhost endpoint'
                }
                onGrant={controller.grantWorkspaceScope}
                onRevoke={() => {
                  void controller.revokeWorkspaceScope();
                }}
              />
            )}
            {activeExternalActivity && (
              <ExternalMcpActivityCard
                activity={activeExternalActivity}
                canOpenObject={Boolean(
                  activeExternalActivity.objectId &&
                    knownObjectIds.has(activeExternalActivity.objectId),
                )}
                canUndo={undoEntries.length > 0}
                onOpenObject={(objectId) =>
                  useWorkspaceStore.getState().openTab(objectId)
                }
                onUndo={handleUndoLatest}
                onDismiss={
                  externalMcpBridge?.dismissExternalActivity ??
                  (() => undefined)
                }
              />
            )}
            {(isSending || isStopping) && (
              <StepProgressCard
                title="Assistant turn"
                status={isStopping ? 'stopped' : 'running'}
                steps={[]}
                isStopping={isStopping}
                onStop={() => {
                  void handleStop();
                }}
              />
            )}
            {messages.map((message) => {
              const isWorking = isRequestAssistantWorkingMessage(message);
              return (
                <div
                  key={message.id}
                  role={isWorking ? 'status' : undefined}
                  aria-live={isWorking ? 'polite' : undefined}
                  className={cn(
                    requestAssistantMessageClassName,
                    isWorking && 'flex items-center gap-2',
                    message.role === 'user'
                      ? 'ml-auto bg-primary-500 text-white'
                      : message.role === 'assistant'
                        ? 'bg-secondary-50 text-secondary-900 dark:bg-secondary-900/30 dark:text-secondary-100'
                        : 'bg-foreground/[0.04] text-foreground/65',
                  )}
                >
                  {isWorking && (
                    <SpinnerIcon
                      title="Working"
                      className="h-4 w-4 shrink-0 animate-spin text-secondary-600 motion-reduce:animate-none dark:text-secondary-300"
                    />
                  )}
                  <span>{message.content}</span>
                </div>
              );
            })}
            {blockedAction && (
              <BlockedActionCard
                action={blockedAction}
                currentWorkspaceId={activeWorkspaceId}
                knownObjectIds={knownObjectIds}
                onShortcutClick={(shortcut) => onShortcutClick(shortcut)}
                onDismiss={controller.dismissBlockedAction}
              />
            )}
            {(undoEntries.length > 0 || undoConflicts.length > 0) && (
              <TaskSummaryCard
                completedItems={undoEntries.map(toTaskSummaryCompletedItem)}
                blockedItems={
                  blockedAction ? [blockedAction.notPerformedStep] : []
                }
                notStartedItems={[]}
                canUndo={undoEntries.length > 0}
                undoConflicts={undoConflicts}
                safePatchesCount={undoEntries[0]?.patches.length ?? 0}
                defaultExpanded={false}
                onOpenItem={(objectId) =>
                  useWorkspaceStore.getState().openTab(objectId)
                }
                onUndo={handleUndoLatest}
                onUndoSafeOnly={handleUndoLatest}
                onKeepAllData={controller.dismissUndoConflicts}
              />
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="border-t border-primary-200/70 bg-secondary-50/55 p-4 dark:border-primary-800/60 dark:bg-secondary-900/15">
            {secretPreflightFindings.length > 0 && (
              <div className="mb-3">
                <SecretPreflightBanner
                  findings={secretPreflightFindings}
                  onEditMessage={clearSecretPreflightFindings}
                  onRemoveDetectedText={() => {
                    setComposerValue('');
                    clearSecretPreflightFindings();
                  }}
                  onReplaceWithPlaceholder={() => {
                    setComposerValue('{{SECRET_TOKEN}}');
                    clearSecretPreflightFindings();
                  }}
                  onOpenEnvironments={() =>
                    useEnvironmentStore.getState().setManageEnvOpen(true)
                  }
                />
              </div>
            )}
            {pendingDuplicateRequest && (
              <div className="mb-3">
                <DuplicatePickerCard
                  options={[
                    {
                      id: pendingDuplicateRequest.existingRequest.id,
                      name: pendingDuplicateRequest.existingRequest.name,
                      methodOrKind:
                        pendingDuplicateRequest.existingRequest.type,
                      maskedTarget:
                        pendingDuplicateRequest.existingRequest.target,
                    },
                  ]}
                  selectedOptionId={pendingDuplicateRequest.existingRequest.id}
                  onSelectOption={() => {}}
                  onUpdateSelected={controller.handleUpdateDuplicateRequest}
                  onCreateNew={controller.handleCreateDuplicateRequest}
                  onCancel={controller.handleCreateDuplicateRequest}
                />
              </div>
            )}
            <Textarea
              value={composerValue}
              onChange={(event) => setComposerValue(event.target.value)}
              disabled={composerState.disabled}
              placeholder={
                selectedAgent
                  ? 'Ask to create, search, or open a request, e.g. “Find and open GitHub users.”'
                  : 'Connect a local agent first.'
              }
              className="min-h-[88px] resize-none"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <span aria-live="polite" className="text-xs text-foreground/45">
                {composerState.status}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleClose}
                  className="h-10 px-3"
                >
                  Close
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleSend}
                  disabled={
                    composerState.disabled || !composerValue.trim() || isSending
                  }
                  isLoading={isSending}
                >
                  Send
                </Button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
