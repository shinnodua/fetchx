import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { SubmitExternalMcpToolResultInput } from '../../../../services/platform';
import { useAiAssistantStore, useWorkspaceStore } from '../../../../store';
import type { BlockedAction, UndoEntry } from '../../utils/assistant';
import {
  EXTERNAL_MCP_AGENT_ID,
  type ExternalMcpActivity,
  processExternalMcpToolCall,
} from '../useExternalMcpBridge';

describe('useExternalMcpBridge processExternalMcpToolCall', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeWorkspaceId: 'ws-1',
      collections: [],
      drafts: {},
      tabs: [],
      activeTabId: '',
    });
    useAiAssistantStore.setState({
      grantedScopesByWorkspace: {},
      grantedScopesByWorkspaceAndAgent: {},
    });
  });

  test('fails closed without mutating workspace when ScopeGrant is missing', async () => {
    const submitted: SubmitExternalMcpToolResultInput[] = [];
    const undoEntries: UndoEntry[] = [];
    const blocked: BlockedAction[] = [];
    const activities: ExternalMcpActivity[] = [];

    await processExternalMcpToolCall({
      event: {
        requestId: 'req-1',
        operationId: 'op-1',
        name: 'requests.create_draft',
        arguments: {
          name: 'Orders',
          type: 'GET',
          target: 'https://api.example.com/orders',
        },
      },
      bridgeEpoch: 1,
      protocolVersion: '2025-11-25',
      activeWorkspaceId: 'ws-1',
      activeObjectId: null,
      revisionsById: {},
      submitToolResult: async (input) => {
        submitted.push(input);
      },
      onUndoEntries: (entries) => undoEntries.push(...entries),
      onBlockedAction: (action) => blocked.push(action),
      onActivity: (activity) => activities.push(activity),
    });

    expect(submitted).toEqual([
      {
        requestId: 'req-1',
        isError: true,
        content: {
          error: 'Workspace assistant scope is not granted in Fetchx.',
        },
      },
    ]);
    expect(Object.keys(useWorkspaceStore.getState().drafts)).toHaveLength(0);
    expect(undoEntries).toHaveLength(0);
    expect(blocked[0]?.reasonClass).toBe('capability-denied');
    expect(activities).toHaveLength(0);
  });

  test('executes allowlisted P0_TOOLS, records UndoEntry and activity when scope is granted', async () => {
    useAiAssistantStore
      .getState()
      .grantWorkspaceScope('ws-1', EXTERNAL_MCP_AGENT_ID);

    const submitted: SubmitExternalMcpToolResultInput[] = [];
    const undoEntries: UndoEntry[] = [];
    const activities: ExternalMcpActivity[] = [];
    const submitToolResult = mock(
      async (input: SubmitExternalMcpToolResultInput) => {
        submitted.push(input);
      },
    );

    await processExternalMcpToolCall({
      event: {
        requestId: 'req-2',
        operationId: 'op-2',
        name: 'requests.create_draft',
        arguments: {
          name: 'Create Order',
          type: 'POST',
          target: 'https://api.example.com/orders',
        },
      },
      bridgeEpoch: 2,
      protocolVersion: '2025-11-25',
      activeWorkspaceId: 'ws-1',
      activeObjectId: null,
      revisionsById: {},
      submitToolResult,
      onUndoEntries: (entries) => undoEntries.push(...entries),
      onActivity: (activity) => activities.push(activity),
      nowMs: 1700000000000,
    });

    expect(submitToolResult).toHaveBeenCalledTimes(1);
    expect(submitted[0]?.isError).toBe(false);
    expect(Object.keys(useWorkspaceStore.getState().drafts)).toHaveLength(1);
    expect(undoEntries).toHaveLength(1);
    expect(activities).toHaveLength(1);
    expect(activities[0]?.toolName).toBe('requests.create_draft');
    expect(activities[0]?.mutationCount).toBeGreaterThan(0);
    expect(activities[0]?.objectId).toBeTruthy();
  });

  test('blocks out-of-allowlist tools even when workspace scope is granted', async () => {
    useAiAssistantStore
      .getState()
      .grantWorkspaceScope('ws-1', EXTERNAL_MCP_AGENT_ID);

    const submitted: SubmitExternalMcpToolResultInput[] = [];
    const blocked: BlockedAction[] = [];

    await processExternalMcpToolCall({
      event: {
        requestId: 'req-3',
        operationId: 'op-3',
        name: 'environment.get_secret',
        arguments: { key: 'API_KEY' },
      },
      bridgeEpoch: 2,
      protocolVersion: '2025-11-25',
      activeWorkspaceId: 'ws-1',
      activeObjectId: null,
      revisionsById: {},
      submitToolResult: async (input) => {
        submitted.push(input);
      },
      onUndoEntries: () => undefined,
      onBlockedAction: (action) => blocked.push(action),
      onActivity: () => undefined,
    });

    expect(submitted[0]).toEqual({
      requestId: 'req-3',
      isError: true,
      content: { error: 'Tool is not allowed.' },
    });
    expect(blocked[0]?.reasonClass).toBe('capability-denied');
  });
});
