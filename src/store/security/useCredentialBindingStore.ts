import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RequestItem } from '../../features/workspace/types';

export const CREDENTIAL_BINDING_SCHEMA_VERSION = 1 as const;
export const CREDENTIAL_BINDING_STORAGE_KEY = 'fetchx-credential-bindings-v1';

export type CredentialSlot =
  | 'target'
  | 'body'
  | `header:${string}`
  | `query:${string}`
  | `formData:${string}`
  | `arg:${string}`;

export type CredentialBindingSource =
  | 'user-approved'
  | 'migration-known-manual';

export interface CredentialBindingKeyParts {
  workspaceId: string;
  objectId: string;
  slot: CredentialSlot;
  approvedOrigin: string;
  approvedNetworkOrRpc: string;
}

export interface CredentialBinding extends CredentialBindingKeyParts {
  bindingKey: string;
  source: CredentialBindingSource;
  approvedRevision: number;
  createdAtMs: number;
}

export interface LegacyMigrationCandidate {
  workspaceId: string;
  request: RequestItem;
  protectedSlots: readonly CredentialSlot[];
  customRpcUrl?: string;
  originKind?: 'local-manual' | 'import' | 'github-pull' | 'duplicate' | 'ai';
  hasGuessedPlaceholder?: boolean;
}

export interface ProtectedSendAuthorityCheck {
  allowed: boolean;
  missingSlots: readonly CredentialSlot[];
  reason: string | null;
}

export function normalizeCredentialSlot(slot: CredentialSlot): CredentialSlot {
  if (slot.startsWith('header:')) {
    return `header:${slot.slice('header:'.length).trim().toLowerCase()}`;
  }
  if (slot.startsWith('query:')) {
    return `query:${slot.slice('query:'.length).trim()}`;
  }
  if (slot.startsWith('formData:')) {
    return `formData:${slot.slice('formData:'.length).trim()}`;
  }
  if (slot.startsWith('arg:')) {
    return `arg:${slot.slice('arg:'.length).trim()}`;
  }
  return slot;
}

export function normalizeApprovedOrigin(target: string): string {
  const trimmed = target.trim();
  if (!trimmed || trimmed.includes('{{')) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function normalizeApprovedNetworkOrRpc(
  requestType: string,
  network?: string,
  customRpcId?: string,
  customRpcUrl?: string,
): string {
  const normalizedType = requestType.trim().toUpperCase();
  if (
    normalizedType !== 'READ' &&
    normalizedType !== 'WRITE' &&
    normalizedType !== 'SEND'
  ) {
    return '';
  }
  const chainPart = (network ?? '1').trim() || '1';
  const rpcOrigin = customRpcUrl ? normalizeApprovedOrigin(customRpcUrl) : '';
  const rpcPart = customRpcId?.trim() || rpcOrigin || 'default';
  return `chain:${chainPart}|rpc:${rpcPart}`;
}

export function buildCredentialBindingKey(
  parts: CredentialBindingKeyParts,
): string {
  const normalizedSlot = normalizeCredentialSlot(parts.slot);
  return JSON.stringify([
    parts.workspaceId,
    parts.objectId,
    normalizedSlot,
    parts.approvedOrigin,
    parts.approvedNetworkOrRpc,
  ]);
}

function isWeb3RequestType(type: string): boolean {
  const normalized = type.trim().toUpperCase();
  return (
    normalized === 'READ' || normalized === 'WRITE' || normalized === 'SEND'
  );
}

interface CredentialBindingStoreState {
  schemaVersion: typeof CREDENTIAL_BINDING_SCHEMA_VERSION;
  migratedFromVersion: number | null;
  bindings: Record<string, CredentialBinding>;

  grantBinding: (
    parts: CredentialBindingKeyParts & {
      source?: CredentialBindingSource;
      approvedRevision?: number;
      nowMs?: number;
    },
  ) => CredentialBinding;
  getBinding: (parts: CredentialBindingKeyParts) => CredentialBinding | null;
  hasValidBinding: (parts: CredentialBindingKeyParts) => boolean;
  verifyProtectedSendAuthority: (params: {
    workspaceId: string;
    objectId: string;
    protectedSlots: readonly CredentialSlot[];
    approvedOrigin: string;
    approvedNetworkOrRpc: string;
  }) => ProtectedSendAuthorityCheck;
  revokeBinding: (bindingKey: string) => void;
  revokeObjectBindings: (workspaceId: string, objectId: string) => void;
  revokeWorkspaceBindings: (workspaceId: string) => void;
  migrateLegacyRequests: (
    candidates: readonly LegacyMigrationCandidate[],
    nowMs?: number,
  ) => { grantedCount: number; skippedCount: number };
  resetLedger: () => void;
}

export const useCredentialBindingStore = create<CredentialBindingStoreState>()(
  persist(
    (set, get) => ({
      schemaVersion: CREDENTIAL_BINDING_SCHEMA_VERSION,
      migratedFromVersion: null,
      bindings: {},

      grantBinding: (parts) => {
        const normalizedSlot = normalizeCredentialSlot(parts.slot);
        const keyParts: CredentialBindingKeyParts = {
          workspaceId: parts.workspaceId,
          objectId: parts.objectId,
          slot: normalizedSlot,
          approvedOrigin: parts.approvedOrigin,
          approvedNetworkOrRpc: parts.approvedNetworkOrRpc,
        };
        const bindingKey = buildCredentialBindingKey(keyParts);
        const binding: CredentialBinding = {
          ...keyParts,
          bindingKey,
          source: parts.source ?? 'user-approved',
          approvedRevision: parts.approvedRevision ?? 0,
          createdAtMs: parts.nowMs ?? Date.now(),
        };
        set((state) => ({
          bindings: {
            ...state.bindings,
            [bindingKey]: binding,
          },
        }));
        return binding;
      },

      getBinding: (parts) => {
        const bindingKey = buildCredentialBindingKey(parts);
        return get().bindings[bindingKey] ?? null;
      },

      hasValidBinding: (parts) => get().getBinding(parts) !== null,

      verifyProtectedSendAuthority: ({
        workspaceId,
        objectId,
        protectedSlots,
        approvedOrigin,
        approvedNetworkOrRpc,
      }) => {
        if (protectedSlots.length === 0) {
          return { allowed: true, missingSlots: [], reason: null };
        }

        const missingSlots: CredentialSlot[] = [];
        for (const rawSlot of protectedSlots) {
          const slot = normalizeCredentialSlot(rawSlot);
          const hasBinding = get().hasValidBinding({
            workspaceId,
            objectId,
            slot,
            approvedOrigin,
            approvedNetworkOrRpc,
          });
          if (!hasBinding) {
            missingSlots.push(slot);
          }
        }

        if (missingSlots.length > 0) {
          return {
            allowed: false,
            missingSlots,
            reason:
              'Local credential binding is missing or does not match the current destination/network.',
          };
        }

        return { allowed: true, missingSlots: [], reason: null };
      },

      revokeBinding: (bindingKey) => {
        set((state) => {
          const next = { ...state.bindings };
          delete next[bindingKey];
          return { bindings: next };
        });
      },

      revokeObjectBindings: (workspaceId, objectId) => {
        set((state) => {
          const next: Record<string, CredentialBinding> = {};
          for (const [key, binding] of Object.entries(state.bindings)) {
            if (
              binding.workspaceId !== workspaceId ||
              binding.objectId !== objectId
            ) {
              next[key] = binding;
            }
          }
          return { bindings: next };
        });
      },

      revokeWorkspaceBindings: (workspaceId) => {
        set((state) => {
          const next: Record<string, CredentialBinding> = {};
          for (const [key, binding] of Object.entries(state.bindings)) {
            if (binding.workspaceId !== workspaceId) {
              next[key] = binding;
            }
          }
          return { bindings: next };
        });
      },

      migrateLegacyRequests: (candidates, nowMs = Date.now()) => {
        if (get().migratedFromVersion !== null) {
          return { grantedCount: 0, skippedCount: candidates.length };
        }

        const nextBindings = { ...get().bindings };
        let grantedCount = 0;
        let skippedCount = 0;

        for (const candidate of candidates) {
          const {
            workspaceId,
            request,
            protectedSlots,
            customRpcUrl,
            originKind = 'local-manual',
            hasGuessedPlaceholder = false,
          } = candidate;

          // Fail closed for imported, GitHub-pulled, duplicated, AI-created,
          // or guessed-placeholder requests.
          if (
            originKind !== 'local-manual' ||
            hasGuessedPlaceholder ||
            protectedSlots.length === 0
          ) {
            skippedCount += 1;
            continue;
          }

          const approvedOrigin = normalizeApprovedOrigin(request.target);
          const approvedNetworkOrRpc = normalizeApprovedNetworkOrRpc(
            request.type,
            request.network,
            request.customRpcId,
            customRpcUrl,
          );
          const isWeb3 = isWeb3RequestType(request.type);

          // Must have an exact concrete origin (REST) or network/RPC (Web3).
          if (
            (!isWeb3 && !approvedOrigin) ||
            (isWeb3 && !approvedNetworkOrRpc)
          ) {
            skippedCount += 1;
            continue;
          }

          for (const rawSlot of protectedSlots) {
            const slot = normalizeCredentialSlot(rawSlot);
            const keyParts: CredentialBindingKeyParts = {
              workspaceId,
              objectId: request.id,
              slot,
              approvedOrigin,
              approvedNetworkOrRpc,
            };
            const bindingKey = buildCredentialBindingKey(keyParts);
            if (!nextBindings[bindingKey]) {
              nextBindings[bindingKey] = {
                ...keyParts,
                bindingKey,
                source: 'migration-known-manual',
                approvedRevision: 0,
                createdAtMs: nowMs,
              };
            }
          }
          grantedCount += 1;
        }

        set({
          schemaVersion: CREDENTIAL_BINDING_SCHEMA_VERSION,
          migratedFromVersion: 0,
          bindings: nextBindings,
        });

        return { grantedCount, skippedCount };
      },

      resetLedger: () => {
        set({
          schemaVersion: CREDENTIAL_BINDING_SCHEMA_VERSION,
          migratedFromVersion: null,
          bindings: {},
        });
      },
    }),
    {
      name: CREDENTIAL_BINDING_STORAGE_KEY,
      version: CREDENTIAL_BINDING_SCHEMA_VERSION,
    },
  ),
);
