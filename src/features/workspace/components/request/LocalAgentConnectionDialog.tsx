import type React from 'react';
import { CheckSolidIcon, InfoIcon } from '../../../../assets/svgs';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Select,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../../components';
import type {
  LocalAiAgent,
  LocalAiAgentModel,
} from '../../../../services/platform';
import type { LocalAgentConnectTab } from '../../hooks/requestAssistantControllerTypes';
import {
  getLocalAiAgentLabel,
  getLocalAiAgentModelOptions,
} from '../../utils/localAiAgent';
import {
  ExternalMcpBridgeTab,
  type ExternalMcpBridgeTabProps,
} from './ExternalMcpBridgeTab';

export interface LocalAgentQualification {
  qualified: boolean;
  requiresOptIn?: boolean;
  isolationLabel: string;
  unavailableReason?: string;
  destinationLabel?: string;
}

export function getLocalAgentQualificationView(
  agent: LocalAiAgent,
  qualificationByAgentId?: Readonly<Record<string, LocalAgentQualification>>,
): LocalAgentQualification {
  const override = qualificationByAgentId?.[agent.id];
  if (override) {
    return override;
  }
  if (agent.qualified === true) {
    return {
      qualified: true,
      isolationLabel:
        agent.isolationLabel ??
        'Local HTTP inference — model process runs externally; Fetchx enforces tool/data isolation at the app boundary',
      destinationLabel:
        agent.kind === 'http'
          ? 'Localhost endpoint (isolation unverified — cannot confirm offline-only)'
          : undefined,
    };
  }
  if (agent.kind === 'cli') {
    return {
      qualified: false,
      requiresOptIn: true,
      isolationLabel: agent.isolationLabel ?? 'Unisolated CLI',
      unavailableReason:
        agent.unavailableReason ??
        'Runs directly on the host machine without sandbox isolation. Explicit opt-in required.',
      destinationLabel: 'Runs on host machine (filesystem, shell, network)',
    };
  }
  return {
    qualified: false,
    isolationLabel: agent.isolationLabel ?? 'Unverified',
    unavailableReason:
      agent.unavailableReason ??
      'Runtime qualification has not been verified for MCP assistant tasks.',
    destinationLabel:
      'Localhost endpoint (isolation unverified — cannot confirm offline-only)',
  };
}

interface LocalAgentConnectionDialogProps {
  acknowledgedUnisolatedAgents?: Readonly<Record<string, boolean>>;
  activeTab?: LocalAgentConnectTab;
  agents: LocalAiAgent[];
  error: string | null;
  externalMcpBridge?: Omit<
    ExternalMcpBridgeTabProps,
    'isDesktop' | 'isDialogOpen'
  >;
  isDesktop: boolean;
  isDiscovering: boolean;
  isOpen: boolean;
  isLoadingModels: boolean;
  modelError: string | null;
  models: LocalAiAgentModel[];
  qualificationByAgentId?: Readonly<Record<string, LocalAgentQualification>>;
  selectedAgentId: string;
  selectedModelId: string;
  onClose: () => void;
  onConnect: (agentId: string) => void;
  onModelChange: (modelId: string) => void;
  onRefresh: () => void;
  onTabChange?: (tab: LocalAgentConnectTab) => void;
  onToggleUnisolatedOptIn?: (agentId: string, acknowledged: boolean) => void;
}

const AgentListSkeleton = () => (
  <div className="overflow-hidden rounded-xl border border-foreground/10">
    {[1, 2].map((item) => (
      <div
        key={item}
        className="flex items-center justify-between gap-4 border-b border-foreground/10 p-4 last:border-b-0"
      >
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-48 max-w-full" />
        </div>
        <Skeleton className="h-9 w-20 shrink-0 rounded-xl" />
      </div>
    ))}
  </div>
);

export const LocalAgentConnectionDialog: React.FC<
  LocalAgentConnectionDialogProps
> = ({
  activeTab = 'local-agents',
  agents,
  error,
  externalMcpBridge,
  isDesktop,
  isDiscovering,
  isOpen,
  isLoadingModels,
  modelError,
  models,
  qualificationByAgentId,
  selectedAgentId,
  selectedModelId,
  onClose,
  onConnect,
  onModelChange,
  onRefresh,
  onTabChange,
}) => (
  <Dialog
    isOpen={isOpen}
    onClose={onClose}
    title="Connect a local agent"
    description="Choose a detected local service, AI CLI, or external MCP."
    className="flex max-h-[calc(100dvh-1.5rem)] max-w-xl flex-col overflow-hidden"
  >
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs
        defaultValue="local-agents"
        value={activeTab}
        onValueChange={(value) => onTabChange?.(value as LocalAgentConnectTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mb-4 shrink-0 self-start">
          <TabsTrigger value="local-agents">Local Agents</TabsTrigger>
          <TabsTrigger value="external-mcp" className="gap-1.5">
            <span>External MCP Bridge</span>
            {externalMcpBridge?.bridgeStatus.enabled && (
              <Badge
                variant="secondary"
                className="ml-1 px-1.5 py-0 text-[10px]"
              >
                Active
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <div className="min-h-0 flex-1 overflow-y-auto px-0.5 pb-1 pr-1">
          <TabsContent value="local-agents" className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Available agents
                </p>
                <p className="mt-1 text-xs leading-5 text-foreground/55">
                  CLI agents run with the permissions configured in their own
                  tools. Only connect one you trust.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRefresh}
                isLoading={isDiscovering}
                disabled={!isDesktop}
                className="shrink-0 border border-foreground/10"
              >
                Refresh
              </Button>
            </div>

            {!isDesktop ? (
              <Alert
                title="Open Fetchx Desktop"
                icon={
                  <InfoIcon title="Desktop app required" className="h-5 w-5" />
                }
              >
                Local agents run on your computer and can only be connected from
                the desktop app.
              </Alert>
            ) : error ? (
              <Alert
                variant="destructive"
                title="Detection failed"
                icon={
                  <InfoIcon
                    title="Agent detection failed"
                    className="h-5 w-5"
                  />
                }
              >
                {error}
              </Alert>
            ) : isDiscovering ? (
              <AgentListSkeleton />
            ) : agents.length > 0 ? (
              <>
                <div className="overflow-hidden rounded-xl border border-foreground/10">
                  {agents.map((agent) => {
                    const isSelected = agent.id === selectedAgentId;
                    const qualification = getLocalAgentQualificationView(
                      agent,
                      qualificationByAgentId,
                    );
                    const canConnect =
                      qualification.qualified || agent.kind === 'cli';
                    const isConnectDisabled = isSelected || !canConnect;
                    return (
                      <div
                        key={agent.id}
                        className="border-b border-foreground/10 p-4 last:border-b-0"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-foreground">
                                {agent.name}
                              </p>
                              <Badge
                                variant={
                                  agent.kind === 'cli' ? 'primary' : 'ghost'
                                }
                              >
                                {agent.kind === 'cli' ? 'CLI' : 'Local service'}
                              </Badge>
                              <Badge
                                variant={
                                  qualification.qualified
                                    ? 'secondary'
                                    : 'ghost'
                                }
                                className={
                                  qualification.qualified
                                    ? undefined
                                    : agent.kind === 'cli'
                                      ? 'bg-status-warning/15 text-status-warning'
                                      : 'bg-destructive/15 text-destructive'
                                }
                              >
                                {qualification.qualified
                                  ? 'Qualified'
                                  : agent.kind === 'cli'
                                    ? 'Unisolated CLI'
                                    : 'Unavailable'}
                              </Badge>
                            </div>
                            <p className="mt-1 truncate font-mono text-xs text-foreground/50">
                              {getLocalAiAgentLabel(agent)}
                            </p>
                            <p className="mt-1 text-xs text-foreground/65">
                              {qualification.isolationLabel}
                              {qualification.destinationLabel
                                ? ` • ${qualification.destinationLabel}`
                                : ''}
                            </p>
                            {!qualification.qualified &&
                              agent.kind !== 'cli' &&
                              qualification.unavailableReason && (
                                <p className="mt-1 text-xs text-destructive">
                                  {qualification.unavailableReason}
                                </p>
                              )}
                          </div>
                          <Button
                            type="button"
                            variant={isSelected ? 'secondary' : 'outline'}
                            size="sm"
                            onClick={() => {
                              if (!canConnect) return;
                              onConnect(agent.id);
                            }}
                            disabled={isConnectDisabled}
                            className="min-w-24 shrink-0"
                          >
                            {isSelected && (
                              <CheckSolidIcon
                                title="Connected"
                                className="mr-1.5 h-4 w-4"
                              />
                            )}
                            {isSelected
                              ? 'Connected'
                              : canConnect
                                ? 'Connect'
                                : 'Unavailable'}
                          </Button>
                        </div>
                        {agent.kind === 'cli' && (
                          <Alert
                            variant="warning"
                            title="Unisolated CLI runtime"
                            icon={
                              <InfoIcon
                                title="Unisolated CLI warning"
                                className="h-5 w-5"
                              />
                            }
                            className="mt-3"
                          >
                            <p>
                              This CLI runs directly on your host machine with
                              filesystem, shell, and network access outside
                              Fetchx&rsquo;s sandbox.
                            </p>
                          </Alert>
                        )}
                      </div>
                    );
                  })}
                </div>
                {selectedAgentId && (
                  <>
                    <Select
                      label="Model"
                      value={selectedModelId}
                      options={getLocalAiAgentModelOptions(models)}
                      placeholder="Use agent default model"
                      onChange={onModelChange}
                      disabled={isLoadingModels}
                      isLoading={isLoadingModels}
                      loadingLabel="Loading models…"
                    />
                    {modelError && !isLoadingModels && (
                      <p className="text-xs text-destructive" role="status">
                        {modelError}
                      </p>
                    )}
                  </>
                )}
              </>
            ) : (
              <Alert
                title="No supported agents found"
                icon={<InfoIcon title="No agents found" className="h-5 w-5" />}
              >
                Install a supported CLI or start a local model service such as
                Ollama or LM Studio, then select Refresh.
              </Alert>
            )}
          </TabsContent>

          <TabsContent value="external-mcp">
            {externalMcpBridge ? (
              <ExternalMcpBridgeTab
                isDesktop={isDesktop}
                isDialogOpen={isOpen}
                {...externalMcpBridge}
              />
            ) : null}
          </TabsContent>
        </div>
      </Tabs>

      <div className="mt-5 flex shrink-0 justify-end border-t border-foreground/10 pt-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  </Dialog>
);
