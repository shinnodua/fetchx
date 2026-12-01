import type { RequestItem } from '../../features/workspace/types';
import {
  type AssistantSession,
  type AssistantToolName,
  createBlockedAction,
  projectSafeContext,
  type SideEffectContext,
} from '../../features/workspace/utils/assistant';
import {
  type AssistantActionWorkspace,
  executeAssistantActionPlan,
} from '../../features/workspace/utils/assistantActionExecutor';
import { parseRequestImportContent } from '../../features/workspace/utils/requestImport';
import type { ValidatedMcpToolCall } from '../../services/platform';
import {
  asDraftFields,
  buildUndoEntry,
  commitAndOpenRequestResult,
  handleRenameCollectionToolCall,
  isValidRevision,
  resolveCollectionInWorkspace,
  resolveRequestInWorkspace,
  type ToolDispatchResult,
} from './mcpToolHelpers';
import { dispatchReadOrNavigationMcpToolCall } from './mcpToolNavigationHandlers';

export type { ToolDispatchResult };

export function dispatchAllowedMcpToolCall(params: {
  toolName: AssistantToolName;
  call: ValidatedMcpToolCall;
  session: AssistantSession;
  activeObjectId: string | null;
  workspace: AssistantActionWorkspace;
  sideEffectContext: SideEffectContext;
  nowMs: number;
}): ToolDispatchResult {
  const {
    toolName,
    call,
    session,
    activeObjectId,
    workspace,
    sideEffectContext,
    nowMs,
  } = params;
  const state = workspace.getState();
  const safeCtx = projectSafeContext({
    collections: state.collections,
    draftRequests: Object.values(state.drafts),
    activeObjectId,
    revisionsById: state.revisionsById,
  });

  const readOrNavResult = dispatchReadOrNavigationMcpToolCall({
    toolName,
    call,
    activeObjectId,
    workspace,
    sideEffectContext,
    safeCtx,
    nowMs,
  });
  if (readOrNavResult) return readOrNavResult;

  if (toolName === 'requests.import_curl') {
    const curl =
      typeof call.arguments.curl === 'string' ? call.arguments.curl.trim() : '';
    if (!curl) {
      return {
        content: { error: 'cURL command is required.' },
        isError: true,
        committed: false,
      };
    }
    let parsed: Partial<RequestItem>;
    try {
      parsed = parseRequestImportContent(curl);
    } catch {
      return {
        content: { error: 'Could not parse cURL command.' },
        isError: true,
        committed: false,
      };
    }
    const collection = call.arguments.collectionId
      ? resolveCollectionInWorkspace(
          call.arguments.collectionId,
          workspace,
          activeObjectId,
        )
      : null;
    if (call.arguments.collectionId && !collection) {
      return {
        content: { error: 'Target collection not found.' },
        isError: true,
        committed: false,
      };
    }
    const customName =
      typeof call.arguments.name === 'string' && call.arguments.name.trim()
        ? call.arguments.name.trim()
        : undefined;
    const res = executeAssistantActionPlan(
      {
        kind: 'create_request',
        collectionName: collection?.name,
        request: {
          ...parsed,
          name: customName || parsed.name || 'Imported Request',
          type: parsed.type || 'GET',
          target: parsed.target || '',
        },
      },
      workspace,
      {
        operationId: call.operationId,
        workspaceId: session.workspaceId,
        sideEffectContext,
        nowMs,
      },
    );
    if (!res.receipt) {
      return {
        content: { error: 'Could not import cURL request.' },
        isError: true,
        committed: false,
      };
    }
    return commitAndOpenRequestResult(
      workspace,
      res.receipt,
      call.operationId,
      session,
      nowMs,
    );
  }

  if (toolName === 'requests.create_draft') {
    const fields = asDraftFields(call.arguments);
    const collection = call.arguments.collectionId
      ? resolveCollectionInWorkspace(
          call.arguments.collectionId,
          workspace,
          activeObjectId,
        )
      : null;
    if (call.arguments.collectionId && !collection) {
      return {
        content: { error: 'Target collection not found.' },
        isError: true,
        committed: false,
      };
    }
    const res = executeAssistantActionPlan(
      {
        kind: 'create_request',
        collectionName: collection?.name,
        request: {
          name: fields.name || 'New Request',
          type: fields.type || 'GET',
          target: fields.target || '',
          ...fields,
        },
      },
      workspace,
      {
        operationId: call.operationId,
        workspaceId: session.workspaceId,
        sideEffectContext,
        nowMs,
      },
    );
    if (!res.receipt) {
      return {
        content: { error: 'Could not create draft.' },
        isError: true,
        committed: false,
      };
    }
    return commitAndOpenRequestResult(
      workspace,
      res.receipt,
      call.operationId,
      session,
      nowMs,
    );
  }

  if (toolName === 'requests.patch_draft') {
    const resolved = resolveRequestInWorkspace(
      call.arguments.requestId,
      workspace,
      activeObjectId,
    );
    if (!resolved) {
      return {
        content: { error: 'Target request not found.' },
        isError: true,
        committed: false,
      };
    }
    if (!isValidRevision(call.arguments.expectedRevision)) {
      return {
        content: { error: 'Explicit expectedRevision is required.' },
        isError: true,
        committed: false,
      };
    }
    const res = executeAssistantActionPlan(
      {
        kind: 'update_request',
        objectId: resolved.objectId,
        expectedRevision: call.arguments.expectedRevision,
        request: asDraftFields(call.arguments),
      },
      workspace,
      {
        operationId: call.operationId,
        workspaceId: session.workspaceId,
        sideEffectContext,
        nowMs,
      },
    );
    if (res.conflict) {
      return {
        content: { error: 'Revision conflict.' },
        isError: true,
        committed: false,
        blockedAction: createBlockedAction({
          reasonClass: 'stale-revision',
          notPerformedStep: 'Draft was modified before patch could apply.',
        }),
      };
    }
    if (!res.receipt) {
      return {
        content: { error: 'Could not patch draft.' },
        isError: true,
        committed: false,
      };
    }
    return {
      content: res.receipt.modelProjection,
      isError: false,
      committed: true,
      undoEntry: buildUndoEntry(res.receipt, call.operationId, session, nowMs),
    };
  }

  if (toolName === 'collections.create') {
    const name =
      typeof call.arguments.name === 'string' ? call.arguments.name : '';
    const res = executeAssistantActionPlan(
      { kind: 'create_collection', collectionName: name },
      workspace,
      {
        operationId: call.operationId,
        workspaceId: session.workspaceId,
        sideEffectContext,
        nowMs,
      },
    );
    return res.receipt
      ? {
          content: res.receipt.modelProjection,
          isError: false,
          committed: true,
          undoEntry: buildUndoEntry(
            res.receipt,
            call.operationId,
            session,
            nowMs,
          ),
        }
      : {
          content: { error: 'Could not create collection.' },
          isError: true,
          committed: false,
        };
  }

  if (toolName === 'collections.rename') {
    return handleRenameCollectionToolCall({
      call,
      workspace,
      activeObjectId,
      session,
      sideEffectContext,
      nowMs,
    });
  }

  if (toolName === 'requests.save_to_collection') {
    const resolved = resolveRequestInWorkspace(
      call.arguments.requestId,
      workspace,
      activeObjectId,
    );
    const collection = resolveCollectionInWorkspace(
      call.arguments.collectionId,
      workspace,
      activeObjectId,
    );
    if (!resolved || !collection) {
      return {
        content: { error: 'Target request or collection not found.' },
        isError: true,
        committed: false,
      };
    }
    if (!isValidRevision(call.arguments.expectedRevision)) {
      return {
        content: { error: 'Explicit expectedRevision is required.' },
        isError: true,
        committed: false,
      };
    }
    const res = executeAssistantActionPlan(
      {
        kind: 'save_request_to_collection',
        collectionName: collection.name,
        requestId: resolved.objectId,
        expectedRevision: call.arguments.expectedRevision,
      },
      workspace,
      {
        operationId: call.operationId,
        workspaceId: session.workspaceId,
        sideEffectContext,
        nowMs,
      },
    );
    if (res.conflict) {
      return {
        content: { error: 'Revision conflict.' },
        isError: true,
        committed: false,
        blockedAction: createBlockedAction({
          reasonClass: 'stale-revision',
          notPerformedStep:
            'Request was modified before save_to_collection could apply.',
        }),
      };
    }
    if (res.receipt) {
      return commitAndOpenRequestResult(
        workspace,
        res.receipt,
        call.operationId,
        session,
        nowMs,
      );
    }
    return {
      content: { error: 'Could not save request to collection.' },
      isError: true,
      committed: false,
    };
  }

  return {
    content: { error: 'Unsupported tool.' },
    isError: true,
    committed: false,
  };
}
