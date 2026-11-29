import type { CollectionItem, RequestItem } from '../types';
import {
  createAssistantSideEffectContext,
  type DomainCommandReceipt,
  type InversePatch,
  type SideEffectContext,
} from './assistant';
import {
  type AssistantActionPlan,
  isRedactionMarker,
  mergeSafeRequestPatch,
} from './assistantActionPlan';
import { findCollectionIdByName } from './assistantCollection';

export { isRedactionMarker, mergeSafeRequestPatch };

export type RequestSectionNavigation =
  | 'params'
  | 'headers'
  | 'auth'
  | 'body'
  | 'settings';

export type ResponseModeNavigation = 'pretty' | 'raw' | 'headers';

export interface AssistantActionWorkspaceState {
  activeWorkspaceId: string;
  collections: CollectionItem[];
  drafts: Record<string, RequestItem>;
  revisionsById?: Readonly<Record<string, number>>;
}

export interface AssistantActionWorkspace {
  getState: () => AssistantActionWorkspaceState;
  createRequestDraft: (params: {
    workspaceId: string;
    request: Partial<RequestItem>;
    collectionId?: string;
    sideEffectContext: SideEffectContext;
  }) => {
    requestId: string;
    collectionId: string | null;
    revision: number;
  } | null;
  patchRequestById: (params: {
    workspaceId: string;
    objectId: string;
    expectedRevision: number;
    patch: Partial<RequestItem>;
    sideEffectContext: SideEffectContext;
  }) =>
    | {
        updated: RequestItem;
        previous: RequestItem;
        collectionId: string | null;
        revision: number;
      }
    | { conflict: true; currentRevision: number }
    | null;
  createCollectionByName: (params: {
    workspaceId: string;
    name: string;
    sideEffectContext: SideEffectContext;
  }) => { collectionId: string; revision: number } | null;
  renameCollectionById?: (params: {
    workspaceId: string;
    collectionId: string;
    name: string;
    expectedRevision: number;
    sideEffectContext: SideEffectContext;
  }) =>
    | { previousName: string; revision: number }
    | { conflict: true; currentRevision: number }
    | null;
  saveRequestToCollection: (params: {
    workspaceId: string;
    requestId: string;
    collectionId: string;
    expectedRevision: number;
    sideEffectContext: SideEffectContext;
  }) =>
    | {
        savedRequestId: string;
        previousCollectionId: string | null;
        revision: number;
      }
    | { conflict: true; currentRevision: number }
    | null;
  deleteRequestById?: (params: {
    workspaceId: string;
    requestId: string;
    sideEffectContext: SideEffectContext;
  }) => boolean;
  deleteCollectionById?: (params: {
    workspaceId: string;
    collectionId: string;
    sideEffectContext: SideEffectContext;
  }) => boolean;
  removeRequestFromCollection?: (params: {
    workspaceId: string;
    requestId: string;
    collectionId: string;
    sideEffectContext: SideEffectContext;
  }) => boolean;
  openTab: (requestId: string) => void;
  revealRequestInSidebar?: (requestId: string) => void;
  setCollectionsPanelCollapsed: (collapsed: boolean) => void;
  setSearchTerm: (term: string) => void;
  showRequestSection?: (
    requestId: string,
    section: RequestSectionNavigation,
  ) => void;
  showResponse?: (requestId: string, mode?: ResponseModeNavigation) => void;
  showLogs?: (requestId: string) => void;
}

export interface AssistantActionResult {
  changed: boolean;
  requestNotFound?: boolean;
  conflict?: boolean;
  receipt?: DomainCommandReceipt<InversePatch>;
}

const unchanged: AssistantActionResult = { changed: false };

function ensureCollection(
  workspace: AssistantActionWorkspace,
  workspaceId: string,
  collectionName: string,
  sideEffectContext: SideEffectContext,
): { collectionId: string; revision: number } | null {
  const existingCollectionId = findCollectionIdByName(
    workspace.getState().collections,
    collectionName,
  );
  if (existingCollectionId) {
    const rev = workspace.getState().revisionsById?.[existingCollectionId] ?? 1;
    return { collectionId: existingCollectionId, revision: rev };
  }
  return workspace.createCollectionByName({
    workspaceId,
    name: collectionName,
    sideEffectContext,
  });
}

function showRequestSearch(
  workspace: AssistantActionWorkspace,
  keyword: string,
) {
  workspace.setSearchTerm(keyword);
  workspace.setCollectionsPanelCollapsed(false);
}

export interface ExecuteAssistantActionOptions {
  operationId?: string;
  workspaceId?: string;
  sideEffectContext?: SideEffectContext;
  nowMs?: number;
}

function buildReceipt(params: {
  operationId: string;
  objectId: string;
  objectKind: 'request' | 'collection' | 'ui';
  revision: number;
  committedAtMs: number;
  inversePatch: InversePatch | null;
  safeMessage: string;
  objectHandle?: string;
}): DomainCommandReceipt<InversePatch> {
  return {
    operationId: params.operationId,
    objectId: params.objectId,
    objectKind: params.objectKind,
    revision: params.revision,
    committedAtMs: params.committedAtMs,
    inversePatch: params.inversePatch,
    modelProjection: {
      operationId: params.operationId,
      objectHandle: params.objectHandle ?? params.objectId,
      revision: params.revision,
      outcome: 'committed',
      safeMessage: params.safeMessage,
    },
  };
}

export function executeAssistantActionPlan(
  plan: AssistantActionPlan,
  workspace: AssistantActionWorkspace,
  options: ExecuteAssistantActionOptions = {},
): AssistantActionResult {
  const state = workspace.getState();
  const workspaceId = options.workspaceId ?? state.activeWorkspaceId;
  const sideEffectContext =
    options.sideEffectContext ?? createAssistantSideEffectContext();
  const operationId = options.operationId ?? crypto.randomUUID();
  const nowMs = options.nowMs ?? Date.now();

  if (workspaceId !== state.activeWorkspaceId) {
    return unchanged;
  }

  switch (plan.kind) {
    case 'create_request': {
      const targetCol = plan.collectionName
        ? ensureCollection(
            workspace,
            workspaceId,
            plan.collectionName,
            sideEffectContext,
          )
        : null;
      const created = workspace.createRequestDraft({
        workspaceId,
        request: plan.request,
        collectionId: targetCol?.collectionId,
        sideEffectContext,
      });
      if (!created) return unchanged;
      return {
        changed: true,
        receipt: buildReceipt({
          operationId,
          objectId: created.requestId,
          objectKind: 'request',
          revision: created.revision,
          committedAtMs: nowMs,
          inversePatch: {
            kind: 'delete-request',
            requestId: created.requestId,
            collectionId: created.collectionId,
            expectedRevisionAfterCommand: created.revision,
          },
          safeMessage: 'Created request draft.',
        }),
      };
    }

    case 'update_request': {
      const patched = workspace.patchRequestById({
        workspaceId,
        objectId: plan.objectId,
        expectedRevision: plan.expectedRevision,
        patch: plan.request,
        sideEffectContext,
      });
      if (!patched) return unchanged;
      if ('conflict' in patched) {
        return { changed: false, conflict: true };
      }
      return {
        changed: true,
        receipt: buildReceipt({
          operationId,
          objectId: plan.objectId,
          objectKind: 'request',
          revision: patched.revision,
          committedAtMs: nowMs,
          inversePatch: {
            kind: 'restore-request',
            requestId: plan.objectId,
            collectionId: patched.collectionId,
            previousSnapshot: patched.previous,
            expectedRevisionAfterCommand: patched.revision,
          },
          safeMessage: 'Updated request fields.',
        }),
      };
    }

    case 'create_collection': {
      const created = ensureCollection(
        workspace,
        workspaceId,
        plan.collectionName,
        sideEffectContext,
      );
      if (!created) return unchanged;
      return {
        changed: true,
        receipt: buildReceipt({
          operationId,
          objectId: created.collectionId,
          objectKind: 'collection',
          revision: created.revision,
          committedAtMs: nowMs,
          inversePatch: {
            kind: 'delete-collection',
            collectionId: created.collectionId,
            createdRequestIds: [],
            expectedRevisionAfterCommand: created.revision,
          },
          safeMessage: 'Created collection.',
        }),
      };
    }

    case 'rename_collection': {
      const renamed = workspace.renameCollectionById?.({
        workspaceId,
        collectionId: plan.collectionId,
        name: plan.name,
        expectedRevision: plan.expectedRevision,
        sideEffectContext,
      });
      if (!renamed) return unchanged;
      if ('conflict' in renamed) {
        return { changed: false, conflict: true };
      }
      return {
        changed: true,
        receipt: buildReceipt({
          operationId,
          objectId: plan.collectionId,
          objectKind: 'collection',
          revision: renamed.revision,
          committedAtMs: nowMs,
          inversePatch: {
            kind: 'rename-collection',
            collectionId: plan.collectionId,
            previousName: renamed.previousName,
            expectedRevisionAfterCommand: renamed.revision,
          },
          safeMessage: 'Renamed collection.',
        }),
      };
    }

    case 'save_request_to_collection': {
      const targetCol = ensureCollection(
        workspace,
        workspaceId,
        plan.collectionName,
        sideEffectContext,
      );
      if (!targetCol) return unchanged;
      const saved = workspace.saveRequestToCollection({
        workspaceId,
        requestId: plan.requestId,
        collectionId: targetCol.collectionId,
        expectedRevision: plan.expectedRevision,
        sideEffectContext,
      });
      if (!saved) return unchanged;
      if ('conflict' in saved) {
        return { changed: false, conflict: true };
      }
      return {
        changed: true,
        receipt: buildReceipt({
          operationId,
          objectId: saved.savedRequestId,
          objectKind: 'request',
          revision: saved.revision,
          committedAtMs: nowMs,
          inversePatch: {
            kind: 'remove-from-collection',
            collectionId: targetCol.collectionId,
            requestId: saved.savedRequestId,
            previousCollectionId: saved.previousCollectionId,
            expectedRevisionAfterCommand: saved.revision,
          },
          safeMessage: 'Saved request to collection.',
        }),
      };
    }

    case 'filter_requests':
      showRequestSearch(workspace, plan.keyword);
      return { changed: true };
    case 'open_request':
      workspace.openTab(plan.requestId);
      workspace.revealRequestInSidebar?.(plan.requestId);
      return { changed: true };
    case 'request_not_found':
      showRequestSearch(workspace, plan.keyword);
      return { changed: true, requestNotFound: true };
    default:
      return unchanged;
  }
}
