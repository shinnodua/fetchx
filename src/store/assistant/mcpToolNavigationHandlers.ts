import {
  type AssistantToolName,
  createBlockedAction,
  type SafeContext,
  type SideEffectContext,
} from '../../features/workspace/utils/assistant';
import {
  type AssistantActionWorkspace,
  executeAssistantActionPlan,
  type RequestSectionNavigation,
  type ResponseModeNavigation,
} from '../../features/workspace/utils/assistantActionExecutor';
import type { ValidatedMcpToolCall } from '../../services/platform';
import {
  isValidRevision,
  resolveCollectionInWorkspace,
  resolveRequestInWorkspace,
  type ToolDispatchResult,
  VALID_REQUEST_SECTIONS,
  VALID_RESPONSE_MODES,
} from './mcpToolHelpers';

export function dispatchReadOrNavigationMcpToolCall(params: {
  toolName: AssistantToolName;
  call: ValidatedMcpToolCall;
  activeObjectId: string | null;
  workspace: AssistantActionWorkspace;
  sideEffectContext: SideEffectContext;
  safeCtx: SafeContext;
  nowMs: number;
}): ToolDispatchResult | null {
  const {
    toolName,
    call,
    activeObjectId,
    workspace,
    sideEffectContext,
    safeCtx,
    nowMs,
  } = params;

  if (toolName === 'ui.get_context') {
    return { content: safeCtx, isError: false, committed: false };
  }

  if (toolName === 'collections.list') {
    const limit =
      typeof call.arguments.limit === 'number' && call.arguments.limit > 0
        ? Math.floor(call.arguments.limit)
        : undefined;
    const offset =
      typeof call.arguments.cursor === 'string' &&
      /^\d+$/.test(call.arguments.cursor)
        ? Number.parseInt(call.arguments.cursor, 10)
        : 0;
    const sliced =
      limit !== undefined
        ? safeCtx.collections.slice(offset, offset + limit)
        : safeCtx.collections.slice(offset);
    return {
      content: { collections: sliced },
      isError: false,
      committed: false,
    };
  }

  if (toolName === 'requests.search') {
    const query =
      typeof call.arguments.query === 'string'
        ? call.arguments.query.trim()
        : '';
    const queryLower = query.toLowerCase();
    const targetCollection = call.arguments.collectionId
      ? resolveCollectionInWorkspace(
          call.arguments.collectionId,
          workspace,
          activeObjectId,
        )
      : null;
    if (call.arguments.collectionId && !targetCollection) {
      return {
        content: { error: 'Target collection not found.' },
        isError: true,
        committed: false,
      };
    }
    const filtered = safeCtx.requests.filter((r) => {
      if (targetCollection && r.collectionHandle !== targetCollection.handle) {
        return false;
      }
      return !queryLower || r.alias.toLowerCase().includes(queryLower);
    });
    const offset =
      typeof call.arguments.offset === 'number' && call.arguments.offset >= 0
        ? Math.floor(call.arguments.offset)
        : 0;
    const limit =
      typeof call.arguments.limit === 'number' && call.arguments.limit > 0
        ? Math.floor(call.arguments.limit)
        : undefined;
    return {
      content: {
        requests:
          limit !== undefined
            ? filtered.slice(offset, offset + limit)
            : filtered.slice(offset),
      },
      isError: false,
      committed: false,
    };
  }

  if (toolName === 'requests.open') {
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
    if (
      call.arguments.expectedRevision !== undefined &&
      (!isValidRevision(call.arguments.expectedRevision) ||
        resolved.revision !== call.arguments.expectedRevision)
    ) {
      return {
        content: { error: 'Revision conflict.' },
        isError: true,
        committed: false,
        blockedAction: createBlockedAction({
          reasonClass: 'stale-revision',
          notPerformedStep: 'Request was modified before open could apply.',
        }),
      };
    }
    executeAssistantActionPlan(
      { kind: 'open_request', keyword: '', requestId: resolved.objectId },
      workspace,
      { operationId: call.operationId, sideEffectContext, nowMs },
    );
    return {
      content: { opened: call.arguments.requestId },
      isError: false,
      committed: true,
    };
  }

  if (toolName === 'ui.show_request_section') {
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
    const section = call.arguments.section;
    if (
      typeof section !== 'string' ||
      !VALID_REQUEST_SECTIONS.has(section as RequestSectionNavigation)
    ) {
      return {
        content: { error: 'Invalid request section.' },
        isError: true,
        committed: false,
      };
    }
    const validSection = section as RequestSectionNavigation;
    if (workspace.showRequestSection) {
      workspace.showRequestSection(resolved.objectId, validSection);
    } else {
      workspace.openTab(resolved.objectId);
    }
    return {
      content: { navigated: toolName, section: validSection },
      isError: false,
      committed: true,
    };
  }

  if (toolName === 'ui.show_response') {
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
    if (!resolved.request.response) {
      return {
        content: { error: 'No response is available for this request.' },
        isError: true,
        committed: false,
      };
    }
    const rawMode = call.arguments.mode;
    if (
      rawMode !== undefined &&
      (typeof rawMode !== 'string' ||
        !VALID_RESPONSE_MODES.has(rawMode as ResponseModeNavigation))
    ) {
      return {
        content: { error: 'Invalid response view mode.' },
        isError: true,
        committed: false,
      };
    }
    const mode = (rawMode as ResponseModeNavigation | undefined) ?? 'pretty';
    if (workspace.showResponse) {
      workspace.showResponse(resolved.objectId, mode);
    } else {
      workspace.openTab(resolved.objectId);
    }
    return {
      content: { navigated: toolName, mode },
      isError: false,
      committed: true,
    };
  }

  if (toolName === 'ui.show_logs') {
    const targetIdOrHandle = call.arguments.requestId ?? activeObjectId;
    const resolved = resolveRequestInWorkspace(
      targetIdOrHandle,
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
    if (!resolved.request.response?.logs?.length) {
      return {
        content: { error: 'No logs are available for this request.' },
        isError: true,
        committed: false,
      };
    }
    if (workspace.showLogs) {
      workspace.showLogs(resolved.objectId);
    } else {
      workspace.openTab(resolved.objectId);
    }
    return {
      content: { navigated: toolName },
      isError: false,
      committed: true,
    };
  }

  if (toolName === 'ui.show_search') {
    const query =
      typeof call.arguments.query === 'string' ? call.arguments.query : '';
    executeAssistantActionPlan(
      { kind: 'filter_requests', keyword: query },
      workspace,
      { operationId: call.operationId, sideEffectContext, nowMs },
    );
    return {
      content: { navigated: toolName },
      isError: false,
      committed: true,
    };
  }

  return null;
}
