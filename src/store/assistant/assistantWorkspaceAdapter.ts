import type {
  CollectionItem,
  RequestItem,
} from '../../features/workspace/types';
import {
  canTriggerSideEffect,
} from '../../features/workspace/utils/assistant';
import {
  type AssistantActionWorkspace,
  mergeSafeRequestPatch,
} from '../../features/workspace/utils/assistantActionExecutor';
import { useWorkspaceStore } from '../workspace/useWorkspaceStore';
import {
  cloneRequest,
  createDefaultAbi,
  createId,
  createNewRequestId,
  createRequest,
} from '../workspace/workspaceStoreUtils';

function findRequestLocation(
  collections: readonly CollectionItem[],
  drafts: Readonly<Record<string, RequestItem>>,
  objectId: string,
): { request: RequestItem; collectionId: string | null } | null {
  for (const collection of collections) {
    const found = collection.requests.find((req) => req.id === objectId);
    if (found) {
      return {
        request: drafts[objectId] ?? found,
        collectionId: collection.id,
      };
    }
  }
  if (drafts[objectId]) {
    return { request: drafts[objectId], collectionId: null };
  }
  return null;
}

export function createObjectBoundWorkspaceAdapter(
  revisionsById: Record<string, number>,
): AssistantActionWorkspace {
  const getRevision = (id: string) => revisionsById[id] ?? 1;
  const bumpRevision = (id: string) => {
    const next = getRevision(id) + 1;
    revisionsById[id] = next;
    return next;
  };

  return {
    getState: () => {
      const state = useWorkspaceStore.getState();
      return {
        activeWorkspaceId: state.activeWorkspaceId,
        collections: state.collections,
        drafts: state.drafts,
        revisionsById: { ...revisionsById },
      };
    },

    createRequestDraft: ({
      workspaceId,
      request,
      collectionId,
      sideEffectContext,
    }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return null;
      if (canTriggerSideEffect(sideEffectContext, 'remote-sync')) return null;

      const trimmedName = (request.name || 'Imported Request').trim();
      const type = request.type || 'GET';
      const requestId = collectionId ? createId('r') : createNewRequestId();
      const newReq = createRequest(requestId, trimmedName, type, {
        ...request,
        name: trimmedName,
        type,
        abi: request.abi || createDefaultAbi(type),
        response: null,
      });

      const targetCollectionExists =
        Boolean(collectionId) &&
        state.collections.some((c) => c.id === collectionId);

      useWorkspaceStore.setState((current) => ({
        drafts: {
          ...current.drafts,
          [requestId]: cloneRequest(newReq),
        },
        collections: targetCollectionExists
          ? current.collections.map((col) =>
              col.id === collectionId
                ? { ...col, requests: [...col.requests, newReq] }
                : col,
            )
          : current.collections,
        lastMutationOriginById: {
          ...current.lastMutationOriginById,
          [requestId]: 'assistant',
        },
      }));

      revisionsById[requestId] = 1;
      return {
        requestId,
        collectionId: targetCollectionExists ? (collectionId ?? null) : null,
        revision: 1,
      };
    },

    patchRequestById: ({ workspaceId, objectId, expectedRevision, patch }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return null;

      const location = findRequestLocation(
        state.collections,
        state.drafts,
        objectId,
      );
      if (!location) return null;

      const currentRevision = getRevision(objectId);
      if (currentRevision !== expectedRevision) {
        return { conflict: true, currentRevision };
      }

      const previous = cloneRequest(location.request);
      const updated = mergeSafeRequestPatch(location.request, patch);
      const nextRevision = bumpRevision(objectId);

      useWorkspaceStore.setState((current) => ({
        drafts: current.drafts[objectId]
          ? { ...current.drafts, [objectId]: updated }
          : current.drafts,
        collections: current.collections.map((col) => ({
          ...col,
          requests: col.requests.map((req) =>
            req.id === objectId ? updated : req,
          ),
        })),
        lastMutationOriginById: {
          ...current.lastMutationOriginById,
          [objectId]: 'assistant',
        },
      }));

      return {
        updated,
        previous,
        collectionId: location.collectionId,
        revision: nextRevision,
      };
    },

    createCollectionByName: ({ workspaceId, name }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return null;
      const trimmed = name.trim();
      if (!trimmed) return null;

      const collectionId = createId('c');
      useWorkspaceStore.setState((current) => ({
        collections: [
          ...current.collections,
          { id: collectionId, name: trimmed, requests: [] },
        ],
      }));
      revisionsById[collectionId] = 1;
      return { collectionId, revision: 1 };
    },

    renameCollectionById: ({
      workspaceId,
      collectionId,
      name,
      expectedRevision,
    }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return null;
      const trimmed = name.trim();
      if (!trimmed) return null;

      const target = state.collections.find((c) => c.id === collectionId);
      if (!target) return null;

      const currentRevision = getRevision(collectionId);
      if (currentRevision !== expectedRevision) {
        return { conflict: true, currentRevision };
      }

      const duplicate = state.collections.some(
        (c) =>
          c.id !== collectionId &&
          c.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
      if (duplicate) return null;

      const previousName = target.name;
      const nextRevision = bumpRevision(collectionId);
      useWorkspaceStore.setState((current) => ({
        collections: current.collections.map((c) =>
          c.id === collectionId ? { ...c, name: trimmed } : c,
        ),
      }));
      return { previousName, revision: nextRevision };
    },

    saveRequestToCollection: ({
      workspaceId,
      requestId,
      collectionId,
      expectedRevision,
    }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return null;

      const location = findRequestLocation(
        state.collections,
        state.drafts,
        requestId,
      );
      if (!location) return null;
      if (!state.collections.some((c) => c.id === collectionId)) return null;

      const currentRevision = getRevision(requestId);
      if (currentRevision !== expectedRevision) {
        return { conflict: true, currentRevision };
      }

      const isNew = requestId.startsWith('r-new-');
      const savedRequestId = isNew ? createId('r') : requestId;
      const savedReq: RequestItem = {
        ...cloneRequest(location.request),
        id: savedRequestId,
      };
      const nextRevision = bumpRevision(savedRequestId);

      useWorkspaceStore.setState((current) => {
        const nextDrafts = { ...current.drafts };
        if (isNew) {
          delete nextDrafts[requestId];
          nextDrafts[savedRequestId] = savedReq;
        }
        return {
          drafts: nextDrafts,
          tabs: isNew
            ? current.tabs.map((tabId) =>
                tabId === requestId ? savedRequestId : tabId,
              )
            : current.tabs,
          activeTabId:
            isNew && current.activeTabId === requestId
              ? savedRequestId
              : current.activeTabId,
          collections: current.collections.map((col) => {
            if (col.id === collectionId) {
              const exists = col.requests.some((r) => r.id === savedRequestId);
              return {
                ...col,
                requests: exists
                  ? col.requests.map((r) =>
                      r.id === savedRequestId ? savedReq : r,
                    )
                  : [...col.requests, savedReq],
              };
            }
            if (col.id === location.collectionId) {
              return {
                ...col,
                requests: col.requests.filter((r) => r.id !== requestId),
              };
            }
            return col;
          }),
        };
      });

      return {
        savedRequestId,
        previousCollectionId: location.collectionId,
        revision: nextRevision,
      };
    },

    deleteRequestById: ({ workspaceId, requestId }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return false;
      useWorkspaceStore.setState((current) => {
        const nextDrafts = { ...current.drafts };
        delete nextDrafts[requestId];
        return {
          drafts: nextDrafts,
          tabs: current.tabs.filter((id) => id !== requestId),
          collections: current.collections.map((col) => ({
            ...col,
            requests: col.requests.filter((r) => r.id !== requestId),
          })),
        };
      });
      return true;
    },

    deleteCollectionById: ({ workspaceId, collectionId }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return false;
      useWorkspaceStore.setState((current) => ({
        collections: current.collections.filter((c) => c.id !== collectionId),
      }));
      return true;
    },

    removeRequestFromCollection: ({ workspaceId, requestId, collectionId }) => {
      const state = useWorkspaceStore.getState();
      if (workspaceId !== state.activeWorkspaceId) return false;
      useWorkspaceStore.setState((current) => ({
        collections: current.collections.map((col) =>
          col.id === collectionId
            ? {
                ...col,
                requests: col.requests.filter((r) => r.id !== requestId),
              }
            : col,
        ),
      }));
      return true;
    },

    openTab: (requestId) => useWorkspaceStore.getState().openTab(requestId),
    revealRequestInSidebar: (requestId) =>
      useWorkspaceStore.getState().revealRequestInSidebar(requestId),
    setCollectionsPanelCollapsed: (collapsed) =>
      useWorkspaceStore.getState().setCollectionsPanelCollapsed(collapsed),
    setSearchTerm: (term) => useWorkspaceStore.getState().setSearchTerm(term),
    showRequestSection: (requestId, section) => {
      useWorkspaceStore.getState().openTab(requestId);
      useWorkspaceStore.setState({
        assistantRequestSection: {
          requestId,
          section,
          nonce: Date.now(),
        },
      });
    },
    showResponse: (requestId, mode = 'pretty') => {
      useWorkspaceStore.getState().openTab(requestId);
      useWorkspaceStore.setState({
        assistantResponseView: {
          requestId,
          mode,
          nonce: Date.now(),
        },
      });
    },
    showLogs: (requestId) => {
      useWorkspaceStore.getState().openTab(requestId);
      useWorkspaceStore.setState({
        assistantLogsView: {
          requestId,
          nonce: Date.now(),
        },
      });
    },
  };
}

export { applyUndoEntry } from './assistantUndoAdapter';
