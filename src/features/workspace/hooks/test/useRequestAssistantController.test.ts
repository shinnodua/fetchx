import { beforeEach, describe, expect, test } from 'bun:test';
import {
  getWorkspaceAgentScopeKey,
  useAiAssistantStore,
  useWorkspaceStore,
} from '../../../../store';
import { createObjectBoundWorkspaceAdapter } from '../../../../store/assistant/assistantWorkspaceAdapter';
import {
  dispatchUserShortcut,
  executeControllerUndo,
  executeCreateDuplicateAction,
  executeUpdateDuplicateAction,
  stopActiveAssistantSession,
  validateSendPrerequisites,
} from '../../../../store/assistant/controllerActions';
import { executeMcpToolBatch } from '../../../../store/assistant/mcpToolRunner';
import {
  createAssistantSession,
  createPendingDecision,
  createTurnBudgetState,
  createWorkspaceBudgetWindow,
  revokeAssistantSession,
} from '../../utils/assistant';

describe('RequestAssistantController lifecycle', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeWorkspaceId: 'local-default',
      collections: [],
      drafts: {},
      tabs: [],
      activeTabId: '',
    });
  });

  test('composer secret preflight blocks literal credentials before inference', () => {
    const res = validateSendPrerequisites({
      userMessage:
        'Use Bearer sk_live_secret_token_1234567890 in Authorization',
      selectedAgent: {
        id: 'cli:codex',
        name: 'Codex',
        kind: 'cli',
        protocol: 'mcp',
        qualified: true,
      },
      activeWorkspaceId: 'local-default',
      isScopeGranted: true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.secretFindings?.length).toBeGreaterThan(0);
    }
  });

  test('blocks unqualified runtime and ungranted workspace scope with allowlisted shortcuts', () => {
    const unqualified = validateSendPrerequisites({
      userMessage: 'Create a GET request',
      selectedAgent: {
        id: 'http:ollama',
        name: 'Ollama',
        kind: 'http',
        protocol: 'http',
        qualified: false,
        unavailableReason: 'MCP isolation unavailable.',
      },
      activeWorkspaceId: 'local-default',
      isScopeGranted: true,
    });

    expect(unqualified.ok).toBe(false);
    if (!unqualified.ok) {
      expect(unqualified.blockedAction?.reasonClass).toBe(
        'runtime-unqualified',
      );
      expect(unqualified.blockedAction?.shortcuts[0]?.destination).toBe(
        'agent-manager',
      );
    }

    const noScope = validateSendPrerequisites({
      userMessage: 'Create a GET request',
      selectedAgent: {
        id: 'cli:codex',
        name: 'Codex',
        kind: 'cli',
        protocol: 'mcp',
        qualified: true,
      },
      activeWorkspaceId: 'local-default',
      isScopeGranted: false,
    });

    expect(noScope.ok).toBe(false);
    if (!noScope.ok) {
      expect(noScope.blockedAction?.reasonClass).toBe('capability-denied');
      expect(noScope.blockedAction?.shortcuts[0]?.destination).toBe(
        'workspace-manager',
      );
    }
  });

  test('allows unisolated CLI agents directly without blocking on opt-in', () => {
    const cliAgent = {
      id: 'cli:claude',
      name: 'Claude CLI',
      kind: 'cli' as const,
      command: 'claude',
      protocol: 'cli',
      qualified: false,
      requiresOptIn: true,
    };

    const allowedDirectly = validateSendPrerequisites({
      userMessage: 'Create a GET request',
      selectedAgent: cliAgent,
      activeWorkspaceId: 'local-default',
      isScopeGranted: true,
    });
    expect(allowedDirectly).toEqual({ ok: true });
  });

  test('user-only shortcut dispatcher rejects non-user gestures and cross-workspace shortcuts', () => {
    const nonGesture = dispatchUserShortcut(
      {
        destination: 'agent-manager',
        targetWorkspaceId: 'local-default',
        labelKey: 'Manage Agents',
      },
      false,
    );
    expect(nonGesture.allowed).toBe(false);

    const crossWs = dispatchUserShortcut(
      {
        destination: 'agent-manager',
        targetWorkspaceId: 'other-ws',
        labelKey: 'Manage Agents',
      },
      true,
    );
    expect(crossWs.allowed).toBe(false);

    const allowed = dispatchUserShortcut(
      {
        destination: 'agent-manager',
        targetWorkspaceId: 'local-default',
        labelKey: 'Manage Agents',
      },
      true,
    );
    expect(allowed).toEqual({
      allowed: true,
      destination: 'agent-manager',
      targetObjectId: undefined,
    });
  });

  test('stop transitions session to terminal state and blocks subsequent MCP tool calls', async () => {
    const session = createAssistantSession({
      sessionId: 'sess-1',
      taskId: 'task-1',
      workspaceId: 'local-default',
      runtimeProfileId: 'cli:codex',
      runtimeVersion: '2025-03-26',
      grantedCapabilities: ['draft:create'],
    });

    const stopped = await stopActiveAssistantSession(session);
    expect(stopped?.state).toBe('stopped');
    expect(stopped?.epoch).toBe(2);

    const revisionsById: Record<string, number> = {};
    const batch = executeMcpToolBatch(
      [
        {
          callId: 'c-1',
          operationId: 'op-1',
          name: 'requests.create_draft',
          arguments: {
            name: 'Blocked',
            method: 'GET',
            url: 'https://a.com',
          },
        },
      ],
      {
        session: stopped ?? revokeAssistantSession(session, 'stopped'),
        expectedEpoch: 1,
        activeObjectId: null,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace: createObjectBoundWorkspaceAdapter(revisionsById),
      },
    );

    expect(batch.results[0]?.isError).toBe(true);
    expect(batch.blockedAction?.reasonClass).toBe('session-terminal');
    expect(Object.keys(useWorkspaceStore.getState().drafts)).toHaveLength(0);
  });

  test('duplicate picker create/update and safe undo conflict reporting', () => {
    const revisionsById: Record<string, number> = {};
    const created = executeCreateDuplicateAction({
      response: {
        action: 'create_request',
        message: 'Created',
        request: {
          name: 'Users API',
          type: 'GET',
          target: 'https://api.example.com/users',
        },
      },
      activeRequest: null,
      activeWorkspaceId: 'local-default',
      taskId: 'task-dup',
      revisionsById,
    });

    expect(created.createdRequest).toBe(true);
    expect(created.undoEntry).not.toBeNull();
    const draftIds = Object.keys(useWorkspaceStore.getState().drafts);
    expect(draftIds).toHaveLength(1);
    const createdId = draftIds[0];

    const decision = createPendingDecision({
      decisionId: 'dec-1',
      taskId: 'task-dup',
      workspaceId: 'local-default',
      objectId: createdId,
      revision: revisionsById[createdId] ?? 1,
      operationId: 'op-dup',
      epoch: 1,
      kind: 'duplicate-target',
    });

    const updated = executeUpdateDuplicateAction({
      existingRequest: useWorkspaceStore.getState().drafts[createdId],
      response: {
        action: 'update_request',
        message: 'Updated',
        request: { name: 'Users v2' },
      },
      activeWorkspaceId: 'local-default',
      revisionsById,
      pendingDecisions: [decision],
    });
    expect(updated.updated).toBe(true);
    expect(updated.consumedDecision?.consumed).toBe(true);
    expect(useWorkspaceStore.getState().drafts[createdId]?.name).toBe(
      'Users v2',
    );

    // Simulate user edit bumping revision so assistant undo detects conflict
    revisionsById[createdId] = 99;
    const undoEntry = created.undoEntry;
    expect(undoEntry).not.toBeNull();
    if (!undoEntry) return;
    const undoConflict = executeControllerUndo({
      undoId: undoEntry.undoId,
      undoEntries: [undoEntry],
      revisionsById,
    });
    expect(undoConflict.applied).toBe(false);
    expect(undoConflict.conflicts[0]?.reason).toBe('request-modified-by-user');
    expect(useWorkspaceStore.getState().drafts[createdId]?.name).toBe(
      'Users v2',
    );
  });

  test('enforces explicit expectedRevision on requests.patch_draft, presence checks on ui.show_response/ui.show_logs, and undoEntry on collections.create/requests.save_to_collection', () => {
    const revisionsById: Record<string, number> = {};
    const navigatedSections: Array<{ requestId: string; section: string }> = [];
    const navigatedResponses: Array<{ requestId: string; mode?: string }> = [];
    const navigatedLogs: string[] = [];

    const baseWorkspace = createObjectBoundWorkspaceAdapter(revisionsById);
    const workspace = {
      ...baseWorkspace,
      showRequestSection: (requestId: string, section: string) => {
        navigatedSections.push({ requestId, section });
      },
      showResponse: (requestId: string, mode?: string) => {
        navigatedResponses.push({ requestId, mode });
      },
      showLogs: (requestId: string) => {
        navigatedLogs.push(requestId);
      },
    };

    const session = createAssistantSession({
      sessionId: 'sess-2',
      taskId: 'task-2',
      workspaceId: 'local-default',
      runtimeProfileId: 'cli:codex',
      runtimeVersion: '2025-03-26',
      grantedCapabilities: [
        'draft:create',
        'draft:patch',
        'collection:create',
        'collection:save-draft',
        'ui:navigate-safe',
      ],
    });

    const batch1 = executeMcpToolBatch(
      [
        {
          callId: 'c-col',
          operationId: 'op-col',
          name: 'collections.create',
          arguments: { name: 'Auth' },
        },
        {
          callId: 'c-draft',
          operationId: 'op-draft',
          name: 'requests.create_draft',
          arguments: {
            name: 'Login',
            method: 'POST',
            url: 'https://api.example.com/login',
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: null,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(batch1.results[0]?.isError).toBe(false);
    expect(batch1.results[1]?.isError).toBe(false);
    expect(batch1.undoEntries).toHaveLength(2);

    const createdDraftId = Object.keys(useWorkspaceStore.getState().drafts)[0];
    const createdColId = useWorkspaceStore.getState().collections[0]?.id;
    expect(createdDraftId).toBeDefined();
    expect(createdColId).toBeDefined();

    // Missing expectedRevision on patch_draft must fail
    const missingRevBatch = executeMcpToolBatch(
      [
        {
          callId: 'c-patch-no-rev',
          operationId: 'op-patch-no-rev',
          name: 'requests.patch_draft',
          arguments: { requestId: createdDraftId, name: 'Login v2' },
        },
        {
          callId: 'c-no-resp',
          operationId: 'op-no-resp',
          name: 'ui.show_response',
          arguments: { requestId: createdDraftId, mode: 'raw' },
        },
        {
          callId: 'c-no-logs',
          operationId: 'op-no-logs',
          name: 'ui.show_logs',
          arguments: { requestId: createdDraftId },
        },
        {
          callId: 'c-sec',
          operationId: 'op-sec',
          name: 'ui.show_request_section',
          arguments: { requestId: createdDraftId, section: 'headers' },
        },
        {
          callId: 'c-save',
          operationId: 'op-save',
          name: 'requests.save_to_collection',
          arguments: {
            requestId: createdDraftId,
            collectionId: createdColId,
            expectedRevision: revisionsById[createdDraftId] ?? 1,
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: createdDraftId,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(missingRevBatch.results[0]?.isError).toBe(true);
    expect(missingRevBatch.results[1]?.isError).toBe(true);
    expect(missingRevBatch.results[2]?.isError).toBe(true);
    expect(missingRevBatch.results[3]?.isError).toBe(false);
    expect(missingRevBatch.results[4]?.isError).toBe(false);
    expect(missingRevBatch.undoEntries).toHaveLength(1);
    expect(navigatedSections).toEqual([
      { requestId: createdDraftId, section: 'headers' },
    ]);
    expect(navigatedResponses).toHaveLength(0);
    expect(navigatedLogs).toHaveLength(0);
  });

  test('requests.import_curl auto-opens the imported request tab', () => {
    const session = createAssistantSession({
      sessionId: 'sess-import',
      taskId: 'task-import',
      workspaceId: 'local-default',
      runtimeProfileId: 'http:ollama',
      runtimeVersion: '2025-11-25',
      grantedCapabilities: ['curl:parse'],
    });

    const revisionsById: Record<string, number> = {};
    const workspace = createObjectBoundWorkspaceAdapter(revisionsById);
    const batch = executeMcpToolBatch(
      [
        {
          callId: 'c-curl',
          operationId: 'op-curl',
          name: 'requests.import_curl',
          arguments: {
            curl: 'curl -X POST https://api.example.com/orders -H "Accept: application/json"',
            name: 'Create Order',
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: null,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(batch.results[0]?.isError).toBe(false);
    const createdIds = Object.keys(useWorkspaceStore.getState().drafts);
    expect(createdIds).toHaveLength(1);
    const importedId = createdIds[0]!;
    expect(useWorkspaceStore.getState().tabs).toContain(importedId);
    expect(useWorkspaceStore.getState().activeTabId).toBe(importedId);
  });

  test('saving an imported draft into an existing collection preserves other requests and updates activeTabId', () => {
    useWorkspaceStore.setState({
      collections: [
        {
          id: 'col-existing',
          name: 'Orders',
          requests: [
            {
              id: 'r-existing-1',
              name: 'List Orders',
              type: 'GET',
              target: 'https://api.example.com/orders',
              abi: '',
              functionName: '',
              network: '1',
              args: {},
              headers: [],
              queryParams: [],
              body: '',
              response: null,
              savedResponses: [],
              savedResponsesCollapsed: false,
            },
          ],
        },
      ],
      drafts: {},
      tabs: [],
      activeTabId: '',
    });

    const session = createAssistantSession({
      sessionId: 'sess-save-preserve',
      taskId: 'task-save-preserve',
      workspaceId: 'local-default',
      runtimeProfileId: 'http:ollama',
      runtimeVersion: '2025-11-25',
      grantedCapabilities: ['curl:parse', 'collection:save-draft'],
    });

    const revisionsById: Record<string, number> = {};
    const workspace = createObjectBoundWorkspaceAdapter(revisionsById);
    const importBatch = executeMcpToolBatch(
      [
        {
          callId: 'c-curl-2',
          operationId: 'op-curl-2',
          name: 'requests.import_curl',
          arguments: {
            curl: 'curl -X POST https://api.example.com/orders',
            name: 'Create Order',
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: null,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(importBatch.results[0]?.isError).toBe(false);
    const importedId = useWorkspaceStore.getState().activeTabId;
    expect(importedId.startsWith('r-new-')).toBe(true);

    const saveBatch = executeMcpToolBatch(
      [
        {
          callId: 'c-save-2',
          operationId: 'op-save-2',
          name: 'requests.save_to_collection',
          arguments: {
            requestId: importedId,
            collectionId: 'col-existing',
            expectedRevision: revisionsById[importedId] ?? 1,
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: importedId,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(saveBatch.results[0]?.isError).toBe(false);
    const col = useWorkspaceStore
      .getState()
      .collections.find((c) => c.id === 'col-existing');
    expect(col?.requests.map((r) => r.name)).toEqual([
      'List Orders',
      'Create Order',
    ]);
    const savedId = col?.requests[1]?.id;
    expect(savedId).toBeDefined();
    expect(useWorkspaceStore.getState().activeTabId).toBe(savedId);
    expect(useWorkspaceStore.getState().tabs).toContain(savedId);
  });

  test('scope grants persist independently per (workspaceId, agentId) when switching agents', () => {
    const store = useAiAssistantStore.getState();
    store.grantWorkspaceScope('ws-1', 'cli:claude');
    store.grantWorkspaceScope('ws-1', 'cli:codex');

    const { grantedScopesByWorkspaceAndAgent } = useAiAssistantStore.getState();
    expect(
      grantedScopesByWorkspaceAndAgent[
        getWorkspaceAgentScopeKey('ws-1', 'cli:claude')
      ]?.agentId,
    ).toBe('cli:claude');
    expect(
      grantedScopesByWorkspaceAndAgent[
        getWorkspaceAgentScopeKey('ws-1', 'cli:codex')
      ]?.agentId,
    ).toBe('cli:codex');

    store.revokeWorkspaceScope('ws-1', 'cli:codex');
    const afterRevoke = useAiAssistantStore.getState();
    expect(
      afterRevoke.grantedScopesByWorkspaceAndAgent[
        getWorkspaceAgentScopeKey('ws-1', 'cli:claude')
      ],
    ).toBeDefined();
    expect(
      afterRevoke.grantedScopesByWorkspaceAndAgent[
        getWorkspaceAgentScopeKey('ws-1', 'cli:codex')
      ],
    ).toBeUndefined();
  });

  test('collections.rename renames collection by name and supports safe Undo', () => {
    useWorkspaceStore.setState({
      collections: [
        { id: 'col-new', name: 'New Collection', requests: [] },
      ],
      drafts: {},
      tabs: [],
      activeTabId: '',
    });

    const session = createAssistantSession({
      sessionId: 'sess-rename',
      taskId: 'task-rename',
      workspaceId: 'local-default',
      runtimeProfileId: 'cli:claude',
      runtimeVersion: '2025-11-25',
      grantedCapabilities: ['collection:create'],
    });

    const revisionsById: Record<string, number> = { 'col-new': 1 };
    const workspace = createObjectBoundWorkspaceAdapter(revisionsById);
    const batch = executeMcpToolBatch(
      [
        {
          callId: 'c-rename',
          operationId: 'op-rename',
          name: 'collections.rename',
          arguments: {
            collectionId: 'New Collection',
            name: 'My Cols',
          },
        },
      ],
      {
        session,
        expectedEpoch: 1,
        activeObjectId: null,
        turnBudget: createTurnBudgetState(),
        workspaceBudget: createWorkspaceBudgetWindow('local-default'),
        workspace,
      },
    );

    expect(batch.results[0]?.isError).toBe(false);
    expect(useWorkspaceStore.getState().collections[0]?.name).toBe('My Cols');
    expect(batch.undoEntries).toHaveLength(1);

    const undoRes = executeControllerUndo({
      undoId: batch.undoEntries[0]?.undoId ?? '',
      undoEntries: batch.undoEntries,
      revisionsById,
    });
    expect(undoRes.applied).toBe(true);
    expect(useWorkspaceStore.getState().collections[0]?.name).toBe(
      'New Collection',
    );
  });
});
