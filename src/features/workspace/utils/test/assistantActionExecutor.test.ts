import { describe, expect, test } from 'bun:test';
import type { RequestItem } from '../../types';
import { createAssistantSideEffectContext } from '../assistant';
import {
  type AssistantActionWorkspace,
  executeAssistantActionPlan,
  mergeSafeRequestPatch,
} from '../assistantActionExecutor';

function createMockWorkspace(initial?: {
  activeWorkspaceId?: string;
  drafts?: Record<string, RequestItem>;
  revisionsById?: Record<string, number>;
}) {
  const calls: string[] = [];
  const state = {
    activeWorkspaceId: initial?.activeWorkspaceId ?? 'ws-1',
    collections: [
      { id: 'users', name: 'Users', requests: [] as RequestItem[] },
    ],
    drafts: { ...(initial?.drafts ?? {}) },
    revisionsById: { ...(initial?.revisionsById ?? {}) },
  };

  const workspace: AssistantActionWorkspace = {
    getState: () => state,
    createRequestDraft: ({ request, collectionId, sideEffectContext }) => {
      calls.push(
        `create:${sideEffectContext.origin}:${collectionId ?? 'draft'}`,
      );
      const id = 'draft-1';
      state.drafts[id] = {
        id,
        name: request.name ?? 'New',
        type: request.type ?? 'GET',
        target: request.target ?? '',
      };
      state.revisionsById[id] = 1;
      return { requestId: id, collectionId: collectionId ?? null, revision: 1 };
    },
    patchRequestById: ({
      workspaceId,
      objectId,
      expectedRevision,
      patch,
      sideEffectContext,
    }) => {
      calls.push(
        `patch:${sideEffectContext.origin}:${workspaceId}:${objectId}`,
      );
      const existing = state.drafts[objectId];
      if (!existing) return null;
      const currentRev = state.revisionsById[objectId] ?? 1;
      if (currentRev !== expectedRevision) {
        return { conflict: true, currentRevision: currentRev };
      }
      const updated = mergeSafeRequestPatch(existing, patch);
      state.drafts[objectId] = updated;
      state.revisionsById[objectId] = currentRev + 1;
      return {
        updated,
        previous: existing,
        collectionId: null,
        revision: currentRev + 1,
      };
    },
    createCollectionByName: ({ name }) => {
      calls.push(`collection:${name}`);
      return { collectionId: 'users', revision: 1 };
    },
    saveRequestToCollection: ({ requestId, collectionId }) => {
      calls.push(`save:${requestId}:${collectionId}`);
      return {
        savedRequestId: requestId,
        previousCollectionId: null,
        revision: 2,
      };
    },
    openTab: () => calls.push('open'),
    setCollectionsPanelCollapsed: (collapsed: boolean) =>
      calls.push(`collapsed:${collapsed}`),
    setSearchTerm: (term: string) => calls.push(`search:${term}`),
  };

  return { workspace, state, calls };
}

describe('executeAssistantActionPlan', () => {
  test('creates a draft in a collection and returns a DomainCommandReceipt', () => {
    const { workspace, calls } = createMockWorkspace();

    const result = executeAssistantActionPlan(
      {
        kind: 'create_request',
        collectionName: 'Users',
        request: { name: 'List users', type: 'GET', target: '/users' },
      },
      workspace,
      { operationId: 'op-1', workspaceId: 'ws-1', nowMs: 1000 },
    );

    expect(result.changed).toBe(true);
    expect(result.receipt?.objectId).toBe('draft-1');
    expect(result.receipt?.inversePatch).toEqual({
      kind: 'delete-request',
      requestId: 'draft-1',
      collectionId: 'users',
      expectedRevisionAfterCommand: 1,
    });
    expect(calls).toEqual(['create:assistant:users']);
  });

  test('filters the sidebar when an opened request cannot be found', () => {
    const { workspace, calls } = createMockWorkspace();

    expect(
      executeAssistantActionPlan(
        { kind: 'request_not_found', keyword: 'payments' },
        workspace,
      ),
    ).toEqual({ changed: true, requestNotFound: true });
    expect(calls).toEqual(['search:payments', 'collapsed:false']);
  });

  test('mutates only the bound objectId regardless of active tab and rejects stale revisions', () => {
    const targetReq: RequestItem = {
      id: 'req-bound',
      name: 'Bound Request',
      type: 'GET',
      target: 'https://api.example.com/v1',
    };
    const otherReq: RequestItem = {
      id: 'req-other',
      name: 'Other Tab Request',
      type: 'POST',
      target: 'https://other.example.com',
    };
    const { workspace, state } = createMockWorkspace({
      drafts: { 'req-bound': targetReq, 'req-other': otherReq },
      revisionsById: { 'req-bound': 2, 'req-other': 1 },
    });

    const stale = executeAssistantActionPlan(
      {
        kind: 'update_request',
        objectId: 'req-bound',
        expectedRevision: 1,
        request: { name: 'Should Fail' },
      },
      workspace,
    );
    expect(stale).toEqual({ changed: false, conflict: true });
    expect(state.drafts['req-bound'].name).toBe('Bound Request');

    const ok = executeAssistantActionPlan(
      {
        kind: 'update_request',
        objectId: 'req-bound',
        expectedRevision: 2,
        request: { name: 'Updated Bound' },
      },
      workspace,
      { sideEffectContext: createAssistantSideEffectContext() },
    );
    expect(ok.changed).toBe(true);
    expect(ok.receipt?.revision).toBe(3);
    expect(ok.receipt?.inversePatch?.kind).toBe('restore-request');
    expect(state.drafts['req-bound'].name).toBe('Updated Bound');
    expect(state.drafts['req-other'].name).toBe('Other Tab Request');
  });

  test('preserves protected placeholders and never overwrites with redaction markers', () => {
    const existing: RequestItem = {
      id: 'req-1',
      name: 'Auth Call',
      type: 'GET',
      target: 'https://api.example.com/{{SECRET_PATH}}',
      headers: [
        { key: 'Authorization', value: 'Bearer {{API_TOKEN}}' },
        { key: 'X-Custom', value: 'old' },
      ],
      body: '{"secret":"{{SECRET_BODY}}"}',
    };

    const merged = mergeSafeRequestPatch(existing, {
      name: 'Renamed Call',
      target: '[REDACTED]',
      body: '***',
      headers: [
        { key: 'Authorization', value: '{{REDACTED}}' },
        { key: 'X-Custom', value: 'new' },
      ],
    });

    expect(merged.name).toBe('Renamed Call');
    expect(merged.target).toBe('https://api.example.com/{{SECRET_PATH}}');
    expect(merged.body).toBe('{"secret":"{{SECRET_BODY}}"}');
    expect(merged.headers).toEqual([
      { key: 'Authorization', value: 'Bearer {{API_TOKEN}}' },
      { key: 'X-Custom', value: 'new' },
    ]);
  });
});
