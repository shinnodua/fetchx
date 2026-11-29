import { beforeEach, describe, expect, test } from 'bun:test';
import {
  CREDENTIAL_BINDING_SCHEMA_VERSION,
  normalizeApprovedNetworkOrRpc,
  normalizeApprovedOrigin,
  useCredentialBindingStore,
} from '../useCredentialBindingStore';

describe('useCredentialBindingStore', () => {
  beforeEach(() => {
    useCredentialBindingStore.getState().resetLedger();
  });

  test('grants and verifies exact composite key and fails closed on altered origin, slot, or network', () => {
    const store = useCredentialBindingStore.getState();
    const approvedOrigin = normalizeApprovedOrigin(
      'https://api.example.com/v1',
    );
    const approvedNetworkOrRpc = normalizeApprovedNetworkOrRpc('GET');

    expect(approvedOrigin).toBe('https://api.example.com');
    expect(approvedNetworkOrRpc).toBe('');

    store.grantBinding({
      workspaceId: 'ws-1',
      objectId: 'req-1',
      slot: 'header:Authorization',
      approvedOrigin,
      approvedNetworkOrRpc,
      approvedRevision: 1,
    });

    // Exact match (case-insensitive header slot normalization)
    expect(
      useCredentialBindingStore.getState().verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-1',
        protectedSlots: ['header:authorization'],
        approvedOrigin: 'https://api.example.com',
        approvedNetworkOrRpc: '',
      }),
    ).toEqual({ allowed: true, missingSlots: [], reason: null });

    // Altered origin/port/scheme fails closed
    expect(
      useCredentialBindingStore.getState().verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-1',
        protectedSlots: ['header:authorization'],
        approvedOrigin: 'https://evil.example.com',
        approvedNetworkOrRpc: '',
      }).allowed,
    ).toBe(false);

    // Altered slot fails closed
    expect(
      useCredentialBindingStore.getState().verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-1',
        protectedSlots: ['query:token'],
        approvedOrigin: 'https://api.example.com',
        approvedNetworkOrRpc: '',
      }).allowed,
    ).toBe(false);
  });

  test('migrates v0->v1 granting migration-known-manual only for exact local manual requests and failing closed otherwise', () => {
    const result = useCredentialBindingStore.getState().migrateLegacyRequests([
      {
        workspaceId: 'ws-1',
        originKind: 'local-manual',
        protectedSlots: ['header:Authorization'],
        request: {
          id: 'req-manual',
          name: 'Manual',
          type: 'GET',
          target: 'https://api.trusted.dev/me',
        },
      },
      {
        workspaceId: 'ws-1',
        originKind: 'local-manual',
        protectedSlots: ['arg:privateKey'],
        customRpcUrl: 'https://rpc.trusted.dev:8545/v1',
        request: {
          id: 'req-web3',
          name: 'Web3',
          type: 'WRITE',
          target: '0x1111111111111111111111111111111111111111',
          network: '137',
          customRpcId: 'rpc-poly',
        },
      },
      {
        workspaceId: 'ws-1',
        originKind: 'import',
        protectedSlots: ['header:Authorization'],
        request: {
          id: 'req-imported',
          name: 'Imported',
          type: 'GET',
          target: 'https://api.imported.dev/me',
        },
      },
      {
        workspaceId: 'ws-1',
        originKind: 'local-manual',
        hasGuessedPlaceholder: true,
        protectedSlots: ['header:Authorization'],
        request: {
          id: 'req-guessed',
          name: 'Guessed Placeholder',
          type: 'GET',
          target: 'https://api.trusted.dev/guess',
        },
      },
      {
        workspaceId: 'ws-1',
        originKind: 'local-manual',
        protectedSlots: ['target'],
        request: {
          id: 'req-unresolved-host',
          name: 'Unresolved Host',
          type: 'GET',
          target: 'https://{{HOST}}/me',
        },
      },
    ]);

    expect(result).toEqual({ grantedCount: 2, skippedCount: 3 });

    const state = useCredentialBindingStore.getState();
    expect(state.schemaVersion).toBe(CREDENTIAL_BINDING_SCHEMA_VERSION);
    expect(state.migratedFromVersion).toBe(0);

    const manualBinding = state.getBinding({
      workspaceId: 'ws-1',
      objectId: 'req-manual',
      slot: 'header:authorization',
      approvedOrigin: 'https://api.trusted.dev',
      approvedNetworkOrRpc: '',
    });
    expect(manualBinding?.source).toBe('migration-known-manual');

    const web3Binding = state.getBinding({
      workspaceId: 'ws-1',
      objectId: 'req-web3',
      slot: 'arg:privateKey',
      approvedOrigin: '',
      approvedNetworkOrRpc: 'chain:137|rpc:rpc-poly',
    });
    expect(web3Binding?.source).toBe('migration-known-manual');

    // Imported, guessed-placeholder, and unresolved-host fail closed
    expect(
      state.verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-imported',
        protectedSlots: ['header:authorization'],
        approvedOrigin: 'https://api.imported.dev',
        approvedNetworkOrRpc: '',
      }).allowed,
    ).toBe(false);
    expect(
      state.verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-guessed',
        protectedSlots: ['header:authorization'],
        approvedOrigin: 'https://api.trusted.dev',
        approvedNetworkOrRpc: '',
      }).allowed,
    ).toBe(false);
    expect(
      state.verifyProtectedSendAuthority({
        workspaceId: 'ws-1',
        objectId: 'req-unresolved-host',
        protectedSlots: ['target'],
        approvedOrigin: '',
        approvedNetworkOrRpc: '',
      }).allowed,
    ).toBe(false);
  });
});
