import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RequestAssistantController } from '../../../hooks/requestAssistantControllerTypes';
import {
  isRequestAssistantWorkingMessage,
  requestAssistantManageButtonClassName,
  requestAssistantMessageClassName,
  requestAssistantPanelClassName,
  requestAssistantPanelMotion,
  shouldScrollRequestAssistantChatToEnd,
} from '../RequestAssistantChat';
import { RequestAssistantPanel } from '../RequestAssistantPanel';

describe('RequestAssistantChat', () => {
  test('keeps whole words together while wrapping long unbroken content', () => {
    expect(requestAssistantMessageClassName).toContain('max-w-[88%]');
    expect(requestAssistantMessageClassName).toContain('break-words');
    expect(requestAssistantMessageClassName).not.toContain('break-all');
  });

  test('uses a tinted surface to separate the assistant from the workspace', () => {
    expect(requestAssistantPanelClassName).toContain('bg-primary-50/80');
    expect(requestAssistantPanelClassName).toContain('border-primary-200/80');
    expect(requestAssistantPanelClassName).toContain('backdrop-blur-xl');
  });

  test('matches the Manage control height to the compact agent select trigger', () => {
    expect(requestAssistantManageButtonClassName).toContain('h-8');
    expect(requestAssistantManageButtonClassName).not.toContain('h-10');
  });

  test('animates the panel from and toward its launcher', () => {
    expect(requestAssistantPanelMotion.initial).toEqual({
      opacity: 0,
      scale: 0.96,
      y: 12,
    });
    expect(requestAssistantPanelMotion.animate).toEqual({
      opacity: 1,
      scale: 1,
      y: 0,
    });
    expect(requestAssistantPanelMotion.exit).toEqual({
      opacity: 0,
      scale: 0.96,
      y: 12,
    });
  });

  test('identifies the in-progress message for its processing animation', () => {
    expect(
      isRequestAssistantWorkingMessage({
        id: 'working',
        role: 'system',
        content: 'Working on your request. This can take a moment.',
      }),
    ).toBe(true);
    expect(
      isRequestAssistantWorkingMessage({
        id: 'complete',
        role: 'assistant',
        content: 'Working on your request. This can take a moment.',
      }),
    ).toBe(false);
  });

  test('scrolls to the newest message whenever the assistant reopens', () => {
    expect(shouldScrollRequestAssistantChatToEnd(true, 3)).toBe(true);
    expect(shouldScrollRequestAssistantChatToEnd(false, 3)).toBe(false);
    expect(shouldScrollRequestAssistantChatToEnd(true, 0)).toBe(false);
  });
});

describe('RequestAssistantPanel Wave 3 wiring', () => {
  let originalWindowDescriptor: PropertyDescriptor | undefined;

  beforeAll(() => {
    originalWindowDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'window',
    );
    if (typeof globalThis.window !== 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          ...globalThis.window,
          addEventListener:
            globalThis.window.addEventListener ?? (() => undefined),
          removeEventListener:
            globalThis.window.removeEventListener ?? (() => undefined),
          matchMedia:
            globalThis.window.matchMedia ??
            (() => ({
              matches: false,
              media: '',
              onchange: null,
              addListener: () => undefined,
              removeListener: () => undefined,
              addEventListener: () => undefined,
              removeEventListener: () => undefined,
              dispatchEvent: () => false,
            })),
        },
      });
    }
  });

  afterAll(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    }
  });

  test('renders ScopeGrantBanner, StepProgressCard, BlockedActionCard, DuplicatePickerCard, SecretPreflightBanner, and TaskSummaryCard', () => {
    const controller: RequestAssistantController = {
      agents: [
        {
          id: 'ollama',
          name: 'Ollama',
          kind: 'http',
          protocol: 'ollama',
          qualified: true,
        },
      ],
      blockedAction: {
        reasonClass: 'environment-prohibited',
        notPerformedStep: 'Write token to Environment',
        shortcuts: [
          {
            destination: 'environment-manager',
            targetWorkspaceId: 'local',
            labelKey: 'open_environments',
          },
        ],
      },
      chatEndRef: createRef<HTMLDivElement>(),
      clearSecretPreflightFindings: () => {},
      composerState: { disabled: false, status: 'Ready' },
      composerValue: '',
      connectionError: null,
      dismissBlockedAction: () => {},
      dismissUndoConflicts: () => {},
      grantWorkspaceScope: () => {},
      handleClearChatHistory: () => {},
      handleClose: () => {},
      handleCreateDuplicateRequest: () => {},
      handleDispatchShortcut: () => ({ allowed: true }),
      handleOpenAssistant: () => {},
      handleOpenConnectDialog: () => {},
      handleSelectAgent: () => {},
      handleSend: async () => {},
      handleStop: async () => {},
      handleUndo: () => ({ applied: true, conflicts: [] }),
      handleUpdateDuplicateRequest: () => {},
      isClearHistoryDialogOpen: false,
      isConnectDialogOpen: false,
      isConnecting: false,
      isLoadingModels: false,
      isOpen: true,
      isPanelVisible: true,
      isScopeGranted: false,
      isSending: true,
      isStopping: false,
      messages: [],
      modelLoadingError: null,
      models: [],
      pendingDecisions: [],
      pendingDuplicateRequest: {
        existingRequest: {
          id: 'req-1',
          name: 'Get Users',
          type: 'GET',
          target: 'https://api.example.com/users',
        },
        response: {
          summary: 'Duplicate',
          actions: [],
        },
      },
      revokeWorkspaceScope: async () => {},
      secretPreflightFindings: [
        {
          category: 'api-key',
          label: 'Provider API Key or Token',
          hint: 'Remove the key before sending.',
        },
      ],
      selectedAgent: {
        id: 'ollama',
        name: 'Ollama',
        kind: 'http',
        protocol: 'ollama',
        qualified: true,
      },
      selectedAgentId: 'ollama',
      selectedModelId: '',
      setComposerValue: () => {},
      setIsClearHistoryDialogOpen: () => {},
      setIsConnectDialogOpen: () => {},
      setSelectedAgentId: () => {},
      setSelectedAgentModel: () => {},
      undoConflicts: [],
      undoEntries: [
        {
          undoId: 'u-1',
          summary: 'Created draft "Get Users"',
          objectId: 'req-1',
          patches: [],
        },
      ],
    };

    const markup = renderToStaticMarkup(
      createElement(RequestAssistantPanel, {
        controller,
        activeWorkspaceId: 'local',
        activeWorkspaceName: 'Local Workspace',
        knownObjectIds: new Set(['req-1']),
        onShortcutClick: () => {},
      }),
    );

    expect(markup).toContain('Grant workspace scope');
    expect(markup).toContain('Assistant turn');
    expect(markup).toContain('Open Environments');
    expect(markup).toContain('assistant-duplicate-picker-card');
    expect(markup).toContain('Possible credential detected');
    expect(markup).toContain('Task summary');
  });
});
