import type { RequestItem } from '../../features/workspace/types';
import {
  type AssistantSession,
  type BlockedAction,
  createBlockedAction,
  type DomainCommandReceipt,
  type InversePatch,
  projectSafeContext,
  type SideEffectContext,
  type UndoEntry,
} from '../../features/workspace/utils/assistant';
import {
  type AssistantActionWorkspace,
  executeAssistantActionPlan,
  type RequestSectionNavigation,
  type ResponseModeNavigation,
} from '../../features/workspace/utils/assistantActionExecutor';

export const VALID_REQUEST_SECTIONS = new Set<RequestSectionNavigation>([
  'params',
  'headers',
  'auth',
  'body',
  'settings',
]);

export const VALID_RESPONSE_MODES = new Set<ResponseModeNavigation>([
  'pretty',
  'raw',
  'headers',
]);

export interface ToolDispatchResult {
  content: unknown;
  isError: boolean;
  committed: boolean;
  undoEntry?: UndoEntry;
  blockedAction?: BlockedAction;
}

export function resolveRequestInWorkspace(
  idOrHandle: unknown,
  workspace: AssistantActionWorkspace,
  activeObjectId: string | null,
): { objectId: string; revision: number; request: RequestItem } | null {
  if (typeof idOrHandle !== 'string' || !idOrHandle) return null;
  const state = workspace.getState();
  const safe = projectSafeContext({
    collections: state.collections,
    draftRequests: Object.values(state.drafts),
    activeObjectId,
    revisionsById: state.revisionsById,
  });

  const allRequests: RequestItem[] = [
    ...state.collections.flatMap((c) => c.requests),
    ...Object.values(state.drafts),
  ];

  const idx = safe.requests.findIndex((r) => r.handle === idOrHandle);
  const target =
    idx !== -1
      ? allRequests[idx]
      : allRequests.find((r) => r.id === idOrHandle);
  if (!target) return null;

  const effectiveRequest = state.drafts[target.id] ?? target;
  return {
    objectId: target.id,
    revision: state.revisionsById?.[target.id] ?? 1,
    request: effectiveRequest,
  };
}

export function resolveCollectionInWorkspace(
  idOrHandle: unknown,
  workspace: AssistantActionWorkspace,
  activeObjectId: string | null,
): { id: string; name: string; handle: string } | null {
  if (typeof idOrHandle !== 'string' || !idOrHandle) return null;
  const state = workspace.getState();
  const safe = projectSafeContext({
    collections: state.collections,
    draftRequests: Object.values(state.drafts),
    activeObjectId,
    revisionsById: state.revisionsById,
  });

  const idx = safe.collections.findIndex((c) => c.handle === idOrHandle);
  const trimmedName = idOrHandle.trim().toLowerCase();
  const target =
    idx !== -1
      ? state.collections[idx]
      : (state.collections.find((c) => c.id === idOrHandle) ??
        state.collections.find(
          (c) => c.name.trim().toLowerCase() === trimmedName,
        ));
  if (!target) return null;

  const targetIdx = state.collections.indexOf(target);
  return {
    id: target.id,
    name: target.name,
    handle: safe.collections[targetIdx]?.handle ?? idOrHandle,
  };
}

function asKeyValueList(
  raw: unknown,
): { key: string; value: string }[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter(
      (item): item is { key: string; value: string; enabled?: boolean } =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { key?: unknown }).key === 'string' &&
        typeof (item as { value?: unknown }).value === 'string' &&
        (item as { enabled?: unknown }).enabled !== false,
    )
    .map(({ key, value }) => ({ key, value }));
}

export function asDraftFields(
  args: Record<string, unknown>,
): Partial<RequestItem> {
  const fields: Partial<RequestItem> = {};
  if (typeof args.name === 'string') fields.name = args.name;
  if (typeof args.method === 'string') {
    fields.type = args.method.toUpperCase();
  }
  if (typeof args.url === 'string') fields.target = args.url;
  if (typeof args.body === 'string') fields.body = args.body;
  const headers = asKeyValueList(args.headers);
  if (headers) fields.headers = headers;
  const queryParams = asKeyValueList(args.queryParams);
  if (queryParams) fields.queryParams = queryParams;
  return fields;
}

export function isValidRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function buildUndoEntry(
  receipt: DomainCommandReceipt<InversePatch>,
  operationId: string,
  session: AssistantSession,
  nowMs: number,
): UndoEntry | undefined {
  if (!receipt.inversePatch) return undefined;
  return {
    undoId: crypto.randomUUID(),
    operationId,
    taskId: session.taskId,
    workspaceId: session.workspaceId,
    createdAtMs: nowMs,
    patches: [receipt.inversePatch],
    status: 'available',
  };
}

export function commitAndOpenRequestResult(
  workspace: AssistantActionWorkspace,
  receipt: DomainCommandReceipt<InversePatch>,
  operationId: string,
  session: AssistantSession,
  nowMs: number,
): ToolDispatchResult {
  workspace.openTab(receipt.objectId);
  workspace.revealRequestInSidebar?.(receipt.objectId);
  return {
    content: receipt.modelProjection,
    isError: false,
    committed: true,
    undoEntry: buildUndoEntry(receipt, operationId, session, nowMs),
  };
}

export function handleRenameCollectionToolCall(params: {
  call: { operationId: string; arguments: Record<string, unknown> };
  workspace: AssistantActionWorkspace;
  activeObjectId: string | null;
  session: AssistantSession;
  sideEffectContext: SideEffectContext;
  nowMs: number;
}): ToolDispatchResult {
  const { call, workspace, activeObjectId, session, sideEffectContext, nowMs } =
    params;
  const collection = resolveCollectionInWorkspace(
    call.arguments.collectionId,
    workspace,
    activeObjectId,
  );
  const name =
    typeof call.arguments.name === 'string' ? call.arguments.name.trim() : '';
  if (!collection || !name) {
    return {
      content: { error: 'Target collection or new name not found.' },
      isError: true,
      committed: false,
    };
  }
  const state = workspace.getState();
  const currentRevision = state.revisionsById?.[collection.id] ?? 1;
  const expectedRevision = isValidRevision(call.arguments.expectedRevision)
    ? call.arguments.expectedRevision
    : currentRevision;
  const res = executeAssistantActionPlan(
    {
      kind: 'rename_collection',
      collectionId: collection.id,
      name,
      expectedRevision,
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
        notPerformedStep: 'Collection was modified before rename could apply.',
      }),
    };
  }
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
        content: {
          error:
            'Could not rename collection (name may already exist in this workspace).',
        },
        isError: true,
        committed: false,
      };
}
