import { describe, expect, test } from 'bun:test';
import type { RequestItem } from '../../../types';
import { evaluateUndo, type UndoEntry } from '../undo';

const baseRequest: RequestItem = {
  id: 'req-1',
  name: 'Get Users',
  type: 'GET',
  target: 'https://api.example.com/users',
};

describe('assistant undo conflict detection', () => {
  test('allows undo when revisions and collection membership match', () => {
    const entry: UndoEntry = {
      undoId: 'undo-1',
      operationId: 'op-1',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      createdAtMs: 1000,
      status: 'available',
      patches: [
        {
          kind: 'delete-collection',
          collectionId: 'col-ai',
          createdRequestIds: ['req-1'],
          expectedRevisionAfterCommand: 1,
        },
      ],
    };

    const result = evaluateUndo(entry, {
      workspaceId: 'ws-1',
      collections: [
        {
          id: 'col-ai',
          name: 'AI Collection',
          requests: [baseRequest],
        },
      ],
      draftRequests: [],
      revisionsById: { 'col-ai': 1, 'req-1': 1 },
    });

    expect(result.canApply).toBe(true);
    expect(result.conflicts).toHaveLength(0);
    expect(result.safePatches).toHaveLength(1);
  });

  test('detects conflict and preserves user work when user edited the request', () => {
    const entry: UndoEntry = {
      undoId: 'undo-2',
      operationId: 'op-2',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      createdAtMs: 1000,
      status: 'available',
      patches: [
        {
          kind: 'restore-request',
          requestId: 'req-1',
          collectionId: null,
          previousSnapshot: baseRequest,
          expectedRevisionAfterCommand: 2,
        },
      ],
    };

    const result = evaluateUndo(entry, {
      workspaceId: 'ws-1',
      collections: [],
      draftRequests: [baseRequest],
      revisionsById: { 'req-1': 3 },
    });

    expect(result.canApply).toBe(false);
    expect(result.conflicts[0]?.reason).toBe('request-modified-by-user');
    expect(result.safePatches).toHaveLength(0);
  });

  test('detects conflict and preserves user work when user added items to AI-created collection', () => {
    const userAddedRequest: RequestItem = {
      id: 'req-user-added',
      name: 'Manual Request',
      type: 'POST',
      target: 'https://api.example.com/manual',
    };

    const entry: UndoEntry = {
      undoId: 'undo-3',
      operationId: 'op-3',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      createdAtMs: 1000,
      status: 'available',
      patches: [
        {
          kind: 'delete-collection',
          collectionId: 'col-ai',
          createdRequestIds: ['req-1'],
          expectedRevisionAfterCommand: 1,
        },
      ],
    };

    const result = evaluateUndo(entry, {
      workspaceId: 'ws-1',
      collections: [
        {
          id: 'col-ai',
          name: 'AI Collection',
          requests: [baseRequest, userAddedRequest],
        },
      ],
      draftRequests: [],
      revisionsById: { 'col-ai': 1, 'req-1': 1, 'req-user-added': 1 },
    });

    expect(result.canApply).toBe(false);
    expect(result.conflicts[0]?.reason).toBe('collection-has-user-additions');
    expect(result.safePatches).toHaveLength(0);
  });
});
