import {
  evaluateUndo,
  type SideEffectContext,
  type UndoConflict,
  type UndoEntry,
} from '../../features/workspace/utils/assistant';
import type { AssistantActionWorkspace } from '../../features/workspace/utils/assistantActionExecutor';

export function applyUndoEntry(
  entry: UndoEntry,
  workspace: AssistantActionWorkspace,
  sideEffectContext: SideEffectContext,
): { applied: boolean; conflicts: readonly UndoConflict[] } {
  const state = workspace.getState();
  const evaluation = evaluateUndo(entry, {
    workspaceId: state.activeWorkspaceId,
    collections: state.collections,
    draftRequests: Object.values(state.drafts),
    revisionsById: state.revisionsById ?? {},
  });

  if (!evaluation.canApply) {
    return { applied: false, conflicts: evaluation.conflicts };
  }

  for (const patch of evaluation.safePatches) {
    switch (patch.kind) {
      case 'delete-request':
        workspace.deleteRequestById?.({
          workspaceId: entry.workspaceId,
          requestId: patch.requestId,
          sideEffectContext,
        });
        break;
      case 'restore-request':
        workspace.patchRequestById({
          workspaceId: entry.workspaceId,
          objectId: patch.requestId,
          expectedRevision: patch.expectedRevisionAfterCommand,
          patch: patch.previousSnapshot,
          sideEffectContext,
        });
        break;
      case 'delete-collection':
        workspace.deleteCollectionById?.({
          workspaceId: entry.workspaceId,
          collectionId: patch.collectionId,
          sideEffectContext,
        });
        break;
      case 'rename-collection':
        workspace.renameCollectionById?.({
          workspaceId: entry.workspaceId,
          collectionId: patch.collectionId,
          name: patch.previousName,
          expectedRevision: patch.expectedRevisionAfterCommand,
          sideEffectContext,
        });
        break;
      case 'remove-from-collection':
        workspace.removeRequestFromCollection?.({
          workspaceId: entry.workspaceId,
          requestId: patch.requestId,
          collectionId: patch.collectionId,
          sideEffectContext,
        });
        break;
    }
  }

  return { applied: true, conflicts: [] };
}
