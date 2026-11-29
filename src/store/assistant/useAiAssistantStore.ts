import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AssistantCapability } from '../../features/workspace/utils/assistant';

export const DEFAULT_ASSISTANT_CAPABILITIES: readonly AssistantCapability[] = [
  'context:read-safe',
  'collection:list-safe',
  'request:search-local',
  'request:open',
  'draft:create',
  'draft:patch',
  'curl:parse',
  'collection:create',
  'collection:save-draft',
  'ui:navigate-safe',
];

export interface WorkspaceAssistantScope {
  workspaceId: string;
  agentId: string;
  grantedAtMs: number;
  capabilities: readonly AssistantCapability[];
}

export function getWorkspaceAgentScopeKey(
  workspaceId: string,
  agentId: string,
): string {
  return `${workspaceId}:${agentId}`;
}

export function resolveWorkspaceAgentScope(params: {
  workspaceId: string;
  agentId: string;
  grantedScopesByWorkspace: Readonly<Record<string, WorkspaceAssistantScope>>;
  grantedScopesByWorkspaceAndAgent: Readonly<
    Record<string, WorkspaceAssistantScope>
  >;
}): WorkspaceAssistantScope | undefined {
  const {
    workspaceId,
    agentId,
    grantedScopesByWorkspace,
    grantedScopesByWorkspaceAndAgent,
  } = params;
  const legacyScope = grantedScopesByWorkspace[workspaceId];
  return (
    (agentId
      ? grantedScopesByWorkspaceAndAgent[
          getWorkspaceAgentScopeKey(workspaceId, agentId)
        ]
      : undefined) ??
    (legacyScope && (!agentId || legacyScope.agentId === agentId)
      ? legacyScope
      : undefined)
  );
}

interface AiAssistantState {
  selectedAgentId: string;
  selectedAgentModels: Record<string, string>;
  grantedScopesByWorkspace: Record<string, WorkspaceAssistantScope>;
  grantedScopesByWorkspaceAndAgent: Record<string, WorkspaceAssistantScope>;
  acknowledgedUnisolatedAgents: Record<string, boolean>;
  setSelectedAgentId: (agentId: string) => void;
  setSelectedAgentModel: (agentId: string, modelId: string) => void;
  grantWorkspaceScope: (
    workspaceId: string,
    agentId: string,
    capabilities?: readonly AssistantCapability[],
  ) => void;
  revokeWorkspaceScope: (workspaceId: string, agentId?: string) => void;
  acknowledgeUnisolatedAgent: (agentId: string) => void;
  revokeUnisolatedAgent: (agentId: string) => void;
}

export const useAiAssistantStore = create<AiAssistantState>()(
  persist(
    (set) => ({
      selectedAgentId: '',
      selectedAgentModels: {},
      grantedScopesByWorkspace: {},
      grantedScopesByWorkspaceAndAgent: {},
      acknowledgedUnisolatedAgents: {},
      setSelectedAgentId: (selectedAgentId) => set({ selectedAgentId }),
      setSelectedAgentModel: (agentId, modelId) =>
        set((state) => ({
          selectedAgentModels: {
            ...state.selectedAgentModels,
            [agentId]: modelId,
          },
        })),
      grantWorkspaceScope: (
        workspaceId,
        agentId,
        capabilities = DEFAULT_ASSISTANT_CAPABILITIES,
      ) =>
        set((state) => {
          const scope: WorkspaceAssistantScope = {
            workspaceId,
            agentId,
            grantedAtMs: Date.now(),
            capabilities: [...capabilities],
          };
          const key = getWorkspaceAgentScopeKey(workspaceId, agentId);
          return {
            grantedScopesByWorkspace: {
              ...state.grantedScopesByWorkspace,
              [workspaceId]: scope,
            },
            grantedScopesByWorkspaceAndAgent: {
              ...state.grantedScopesByWorkspaceAndAgent,
              [key]: scope,
            },
          };
        }),
      revokeWorkspaceScope: (workspaceId, agentId) =>
        set((state) => {
          const nextByWorkspace = { ...state.grantedScopesByWorkspace };
          const nextByWorkspaceAndAgent = {
            ...state.grantedScopesByWorkspaceAndAgent,
          };
          if (agentId) {
            delete nextByWorkspaceAndAgent[
              getWorkspaceAgentScopeKey(workspaceId, agentId)
            ];
            if (nextByWorkspace[workspaceId]?.agentId === agentId) {
              delete nextByWorkspace[workspaceId];
            }
          } else {
            delete nextByWorkspace[workspaceId];
            const prefix = `${workspaceId}:`;
            for (const key of Object.keys(nextByWorkspaceAndAgent)) {
              if (key.startsWith(prefix)) {
                delete nextByWorkspaceAndAgent[key];
              }
            }
          }
          return {
            grantedScopesByWorkspace: nextByWorkspace,
            grantedScopesByWorkspaceAndAgent: nextByWorkspaceAndAgent,
          };
        }),
      acknowledgeUnisolatedAgent: (agentId) =>
        set((state) => ({
          acknowledgedUnisolatedAgents: {
            ...state.acknowledgedUnisolatedAgents,
            [agentId]: true,
          },
        })),
      revokeUnisolatedAgent: (agentId) =>
        set((state) => {
          const next = { ...state.acknowledgedUnisolatedAgents };
          delete next[agentId];
          return { acknowledgedUnisolatedAgents: next };
        }),
    }),
    {
      name: 'fetchx-ai-assistant-storage',
      partialize: (state) => ({
        selectedAgentId: state.selectedAgentId,
        selectedAgentModels: state.selectedAgentModels,
        grantedScopesByWorkspace: state.grantedScopesByWorkspace,
        grantedScopesByWorkspaceAndAgent:
          state.grantedScopesByWorkspaceAndAgent,
        acknowledgedUnisolatedAgents: state.acknowledgedUnisolatedAgents,
      }),
    },
  ),
);
