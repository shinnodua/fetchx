import type { CollectionItem, RequestItem } from '../../types';

export type InversePatch =
  | {
      kind: 'delete-request';
      requestId: string;
      collectionId: string | null;
      expectedRevisionAfterCommand: number;
    }
  | {
      kind: 'restore-request';
      requestId: string;
      collectionId: string | null;
      previousSnapshot: RequestItem;
      expectedRevisionAfterCommand: number;
    }
  | {
      kind: 'delete-collection';
      collectionId: string;
      createdRequestIds: readonly string[];
      expectedRevisionAfterCommand: number;
    }
  | {
      kind: 'rename-collection';
      collectionId: string;
      previousName: string;
      expectedRevisionAfterCommand: number;
    }
  | {
      kind: 'remove-from-collection';
      collectionId: string;
      requestId: string;
      previousCollectionId: string | null;
      expectedRevisionAfterCommand: number;
    };

export interface UndoEntry {
  undoId: string;
  operationId: string;
  taskId: string;
  workspaceId: string;
  createdAtMs: number;
  patches: readonly InversePatch[];
  status: 'available' | 'applied' | 'conflict';
}

export type UndoConflictReason =
  | 'request-modified-by-user'
  | 'collection-has-user-additions'
  | 'collection-modified-by-user'
  | 'target-missing';

export interface UndoConflict {
  patchKind: InversePatch['kind'];
  objectId: string;
  reason: UndoConflictReason;
  message: string;
}

export interface UndoWorkspaceSnapshot {
  workspaceId: string;
  collections: readonly CollectionItem[];
  draftRequests: readonly RequestItem[];
  revisionsById: Readonly<Record<string, number>>;
}

export interface UndoEvaluationResult {
  canApply: boolean;
  conflicts: readonly UndoConflict[];
  safePatches: readonly InversePatch[];
}

function findRequestRevision(
  snapshot: UndoWorkspaceSnapshot,
  requestId: string,
): { exists: boolean; revision: number | undefined } {
  const inDrafts = snapshot.draftRequests.some((req) => req.id === requestId);
  const inCollections = snapshot.collections.some((col) =>
    col.requests.some((req) => req.id === requestId),
  );
  if (!inDrafts && !inCollections) {
    return { exists: false, revision: undefined };
  }
  return { exists: true, revision: snapshot.revisionsById[requestId] };
}

function evaluatePatch(
  patch: InversePatch,
  snapshot: UndoWorkspaceSnapshot,
): UndoConflict | null {
  switch (patch.kind) {
    case 'delete-request':
    case 'restore-request': {
      const found = findRequestRevision(snapshot, patch.requestId);
      if (!found.exists) {
        return {
          patchKind: patch.kind,
          objectId: patch.requestId,
          reason: 'target-missing',
          message: 'Target request no longer exists in this workspace.',
        };
      }
      if (
        found.revision !== undefined &&
        found.revision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.requestId,
          reason: 'request-modified-by-user',
          message:
            'Request was modified after the assistant change; preserving user edits.',
        };
      }
      return null;
    }

    case 'rename-collection': {
      const collection = snapshot.collections.find(
        (col) => col.id === patch.collectionId,
      );
      if (!collection) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'target-missing',
          message: 'Target collection no longer exists.',
        };
      }
      const colRevision = snapshot.revisionsById[patch.collectionId];
      if (
        colRevision !== undefined &&
        colRevision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'collection-modified-by-user',
          message:
            'Collection was modified after the assistant renamed it; preserving user work.',
        };
      }
      return null;
    }

    case 'delete-collection': {
      const collection = snapshot.collections.find(
        (col) => col.id === patch.collectionId,
      );
      if (!collection) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'target-missing',
          message: 'Target collection no longer exists.',
        };
      }

      const createdSet = new Set(patch.createdRequestIds);
      const hasUserAdditions = collection.requests.some(
        (req) => !createdSet.has(req.id),
      );
      if (hasUserAdditions) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'collection-has-user-additions',
          message:
            'Collection contains items added after the assistant created it; preserving user work.',
        };
      }

      const colRevision = snapshot.revisionsById[patch.collectionId];
      if (
        colRevision !== undefined &&
        colRevision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'collection-modified-by-user',
          message:
            'Collection was modified after the assistant created it; preserving user work.',
        };
      }
      return null;
    }

    case 'rename-collection': {
      const collection = snapshot.collections.find(
        (col) => col.id === patch.collectionId,
      );
      if (!collection) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'target-missing',
          message: 'Target collection no longer exists.',
        };
      }
      const colRevision = snapshot.revisionsById[patch.collectionId];
      if (
        colRevision !== undefined &&
        colRevision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'collection-modified-by-user',
          message:
            'Collection was modified after the assistant renamed it; preserving user work.',
        };
      }
      return null;
    }

    case 'remove-from-collection': {
      const collection = snapshot.collections.find(
        (col) => col.id === patch.collectionId,
      );
      if (!collection) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'target-missing',
          message: 'Target collection no longer exists.',
        };
      }
      const reqInCol = collection.requests.some(
        (req) => req.id === patch.requestId,
      );
      if (!reqInCol) {
        return {
          patchKind: patch.kind,
          objectId: patch.requestId,
          reason: 'target-missing',
          message: 'Request is no longer in the target collection.',
        };
      }
      const reqRevision = snapshot.revisionsById[patch.requestId];
      if (
        reqRevision !== undefined &&
        reqRevision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.requestId,
          reason: 'request-modified-by-user',
          message:
            'Request was modified after being saved; preserving user edits.',
        };
      }
      return null;
    }

    case 'rename-collection': {
      const collection = snapshot.collections.find(
        (col) => col.id === patch.collectionId,
      );
      if (!collection) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'target-missing',
          message: 'Target collection no longer exists.',
        };
      }
      const colRevision = snapshot.revisionsById[patch.collectionId];
      if (
        colRevision !== undefined &&
        colRevision !== patch.expectedRevisionAfterCommand
      ) {
        return {
          patchKind: patch.kind,
          objectId: patch.collectionId,
          reason: 'collection-modified-by-user',
          message:
            'Collection was modified after the assistant renamed it; preserving user work.',
        };
      }
      return null;
    }
  }
}

/**
 * Evaluates an UndoEntry against the current workspace state.
 * Never allows blind deletion or overwrite if the user edited a request
 * or added items to an AI-created collection.
 */
export function evaluateUndo(
  entry: UndoEntry,
  snapshot: UndoWorkspaceSnapshot,
): UndoEvaluationResult {
  if (entry.workspaceId !== snapshot.workspaceId) {
    return {
      canApply: false,
      conflicts: [
        {
          patchKind: entry.patches[0]?.kind ?? 'delete-request',
          objectId: entry.workspaceId,
          reason: 'target-missing',
          message: 'Undo entry belongs to a different workspace.',
        },
      ],
      safePatches: [],
    };
  }

  const conflicts: UndoConflict[] = [];
  const safePatches: InversePatch[] = [];

  for (const patch of entry.patches) {
    const conflict = evaluatePatch(patch, snapshot);
    if (conflict) {
      conflicts.push(conflict);
    } else {
      safePatches.push(patch);
    }
  }

  return {
    canApply: conflicts.length === 0 && safePatches.length > 0,
    conflicts,
    safePatches,
  };
}

export function toTaskSummaryCompletedItem(entry: UndoEntry): {
  id: string;
  label: string;
  objectId: string;
} {
  const firstPatch = entry.patches[0];
  const objectId = firstPatch
    ? firstPatch.kind === 'delete-collection' ||
      firstPatch.kind === 'rename-collection'
      ? firstPatch.collectionId
      : firstPatch.requestId
    : entry.undoId;
  const label =
    firstPatch?.kind === 'delete-request'
      ? 'Created draft'
      : firstPatch?.kind === 'restore-request'
        ? 'Updated request'
        : firstPatch?.kind === 'delete-collection'
          ? 'Created collection'
          : firstPatch?.kind === 'rename-collection'
            ? 'Renamed collection'
            : firstPatch?.kind === 'remove-from-collection'
              ? 'Saved request to collection'
              : 'Assistant change';
  return {
    id: entry.undoId,
    label,
    objectId,
  };
}
