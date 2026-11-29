import { describe, expect, test } from 'bun:test';
import {
  createAssistantSideEffectContext,
  createUserSideEffectContext,
} from '../../utils/assistant/contracts';
import { shouldTriggerAutoLoadAbi } from '../useAutoLoadAbi';
import { canTriggerWorkspaceRemoteSync } from '../useWorkspaceRemoteSync';

describe('SideEffectContext gating for ABI auto-load and workspace remote sync', () => {
  test('blocks ABI auto-load and GitHub remote sync for assistant-origin context', () => {
    const assistantCtx = createAssistantSideEffectContext();
    expect(shouldTriggerAutoLoadAbi(assistantCtx)).toBe(false);
    expect(canTriggerWorkspaceRemoteSync(assistantCtx)).toBe(false);
  });

  test('allows ABI auto-load and GitHub remote sync for user-origin context', () => {
    const userCtx = createUserSideEffectContext();
    expect(shouldTriggerAutoLoadAbi(userCtx)).toBe(true);
    expect(canTriggerWorkspaceRemoteSync(userCtx)).toBe(true);
  });
});
