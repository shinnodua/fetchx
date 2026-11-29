import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BlockedActionCard,
  CredentialReviewContent,
  DuplicatePickerCard,
  ScopeGrantBanner,
  SecretPreflightBanner,
  StepProgressCard,
  TaskSummaryCard,
} from '../index';

describe('Assistant Flamingo UI Components', () => {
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
  test('ScopeGrantBanner renders pre-grant capabilities, exclusions, and granted strip', () => {
    const gateMarkup = renderToStaticMarkup(
      createElement(ScopeGrantBanner, {
        workspaceName: 'Payments API',
        isGranted: false,
        isVerifiedIsolated: true,
        compatibilityLabel: 'Verified isolated',
        destinationLabel: 'Processing: Localhost endpoint (unverified offline)',
        onGrant: () => {},
        onRevoke: () => {},
      }),
    );
    expect(gateMarkup).toContain('Payments API');
    expect(gateMarkup).toContain('No access to Environments or Secrets');
    expect(gateMarkup).toContain(
      'No sending HTTP requests, RPC calls, or signing',
    );
    expect(gateMarkup).toContain('Grant workspace scope');

    const stripMarkup = renderToStaticMarkup(
      createElement(ScopeGrantBanner, {
        workspaceName: 'Payments API',
        isGranted: true,
        isVerifiedIsolated: true,
        compatibilityLabel: 'Verified isolated',
        destinationLabel: 'Processing: Localhost',
        onGrant: () => {},
        onRevoke: () => {},
      }),
    );
    expect(stripMarkup).toContain('Scope: Payments API');
    expect(stripMarkup).toContain('Drafts, Collections, Nav');
    expect(stripMarkup).toContain('Revoke');
  });

  test('StepProgressCard renders discrete status, aria-live milestone, Stop button, and quota notice', () => {
    const runningMarkup = renderToStaticMarkup(
      createElement(StepProgressCard, {
        title: 'Create Orders collection',
        status: 'running',
        steps: [
          {
            id: 's1',
            label: 'Create collection "Orders"',
            status: 'completed',
            maskedTarget: 'col_1',
          },
          {
            id: 's2',
            label: 'Create draft "Create Order"',
            status: 'running',
            maskedTarget: 'https://api.example.com/v1/...',
          },
        ],
        onStop: () => {},
      }),
    );
    expect(runningMarkup).toContain('Running');
    expect(runningMarkup).toContain('aria-live="polite"');
    expect(runningMarkup).toContain('Assistant running');
    expect(runningMarkup).toContain('Stop');
    expect(runningMarkup).toContain('Create collection &quot;Orders&quot;');

    const quotaMarkup = renderToStaticMarkup(
      createElement(StepProgressCard, {
        title: 'Bulk import',
        status: 'quota-reached',
        steps: [],
      }),
    );
    expect(quotaMarkup).toContain('Quota reached');
    expect(quotaMarkup).toContain('12 calls / 10 changes per turn');
  });

  test('BlockedActionCard enforces max 2 shortcuts, disables stale targets, and never renders HTML links', () => {
    const markup = renderToStaticMarkup(
      createElement(BlockedActionCard, {
        action: {
          reasonClass: 'environment-prohibited',
          notPerformedStep:
            'Save [link](https://evil.example) <a href="x">click</a> to Environment',
          shortcuts: [
            {
              destination: 'environment-manager',
              targetWorkspaceId: 'ws-1',
              labelKey: 'open_environments',
            },
            {
              destination: 'request-review',
              targetWorkspaceId: 'ws-1',
              targetObjectId: 'req-missing',
              labelKey: 'open_request',
            },
            {
              destination: 'rpc-manager',
              targetWorkspaceId: 'ws-1',
              labelKey: 'open_rpcs',
            },
          ],
        },
        currentWorkspaceId: 'ws-1',
        knownObjectIds: new Set(['req-existing']),
        onShortcutClick: () => {},
      }),
    );
    expect(markup).toContain('Not performed');
    expect(markup).toContain(
      'Assistant cannot create, view, or modify environments or secrets.',
    );
    expect(markup).toContain('Open Environments');
    expect(markup).toContain('Open Request');
    // 3rd shortcut must not be rendered (max 2)
    expect(markup).not.toContain('Open RPCs');
    // Stale target notice shown because req-missing is not in knownObjectIds
    expect(markup).toContain('Shortcut unavailable');
    // Raw HTML anchor tag is escaped as plain text, never rendered as an <a> CTA
    expect(markup).not.toContain('<a href=');
  });

  test('DuplicatePickerCard renders masked radiogroup and expired state', () => {
    const activeMarkup = renderToStaticMarkup(
      createElement(DuplicatePickerCard, {
        options: [
          {
            id: 'req-1',
            name: 'Create Order',
            collectionBreadcrumb: 'Orders /',
            methodOrKind: 'POST',
            maskedTarget: 'https://api.example.com/v1/orders/...',
            updatedHint: 'Updated 2m ago',
          },
        ],
        selectedOptionId: 'req-1',
        expiresAtLabel: 'Expires in 5 min (at 14:35)',
        onSelectOption: () => {},
        onUpdateSelected: () => {},
        onCreateNew: () => {},
        onCancel: () => {},
      }),
    );
    expect(activeMarkup).toContain('role="radiogroup"');
    expect(activeMarkup).toContain('role="radio"');
    expect(activeMarkup).toContain('aria-checked="true"');
    expect(activeMarkup).toContain('Update selected');
    expect(activeMarkup).toContain('Create new');
    expect(activeMarkup).toContain('Cancel');

    const expiredMarkup = renderToStaticMarkup(
      createElement(DuplicatePickerCard, {
        options: [],
        selectedOptionId: null,
        isExpired: true,
        onSelectOption: () => {},
        onUpdateSelected: () => {},
        onCreateNew: () => {},
        onCancel: () => {},
        onReviewAgain: () => {},
      }),
    );
    expect(expiredMarkup).toContain('Expired — review required');
    expect(expiredMarkup).toContain('Review again from current state');
  });

  test('SecretPreflightBanner renders role="alert" without echoing any secret value', () => {
    const markup = renderToStaticMarkup(
      createElement(SecretPreflightBanner, {
        findings: [
          {
            category: 'api-key',
            label: 'Provider API Key or Token',
            hint: 'Remove the API key/token literal before sending to the assistant.',
          },
        ],
        onEditMessage: () => {},
        onRemoveDetectedText: () => {},
        onReplaceWithPlaceholder: () => {},
        onOpenEnvironments: () => {},
      }),
    );
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('Possible credential detected — message not sent');
    expect(markup).toContain('Provider API Key or Token');
    expect(markup).toContain('Edit message');
    expect(markup).toContain('Remove detected text');
    expect(markup).toContain('Replace with {{PLACEHOLDER}}');
    expect(markup).toContain('Open Environments');
  });

  test('CredentialReviewContent renders endpoint diff, Web3 context, masked ref, and Cancel default', () => {
    const markup = renderToStaticMarkup(
      createElement(CredentialReviewContent, {
        previousEndpoint: {
          origin: 'api.trusted.com',
          scheme: 'https',
          port: '443',
        },
        newEndpoint: {
          origin: 'staging.example.com',
          scheme: 'http',
          port: '8080',
        },
        method: 'POST',
        credentialSlot: 'Header: Authorization',
        maskedVariableRef: '{{API_TOKEN}} (masked — value hidden)',
        web3Context: {
          network: 'Ethereum Mainnet',
          contractOrRecipient: '0x1234...abcd',
        },
        onCancel: () => {},
        onAllow: () => {},
      }),
    );
    expect(markup).toContain('Binding approval required');
    expect(markup).toContain('https://api.trusted.com:443');
    expect(markup).toContain('http://staging.example.com:8080');
    expect(markup).toContain('HTTP downgrade');
    expect(markup).toContain('Header: Authorization');
    expect(markup).toContain('{{API_TOKEN}} (masked — value hidden)');
    expect(markup).toContain('Ethereum Mainnet');
    expect(markup).toContain('Cancel (keep protected)');
    expect(markup).toContain('Allow credential for this destination');
  });

  test('TaskSummaryCard separates buckets and displays undo conflict warning', () => {
    const markup = renderToStaticMarkup(
      createElement(TaskSummaryCard, {
        completedItems: [
          { id: 'c1', label: 'Created draft "Get User"', objectId: 'req-1' },
        ],
        blockedItems: ['Write API token to Environment'],
        notStartedItems: ['Open Body section'],
        canUndo: true,
        undoConflicts: [
          {
            patchKind: 'delete-collection',
            objectId: 'col-1',
            reason: 'collection-has-user-additions',
            message:
              'Collection contains items added after the assistant created it.',
          },
        ],
        safePatchesCount: 1,
        onOpenItem: () => {},
        onUndo: () => {},
        onUndoSafeOnly: () => {},
        onKeepAllData: () => {},
      }),
    );
    expect(markup).toContain('Completed');
    expect(markup).toContain('Blocked (not performed)');
    expect(markup).toContain('Not started');
    expect(markup).toContain('Conflict detected');
    expect(markup).toContain('Undo safe items only (1)');
    expect(markup).toContain('Keep all data');
  });
});
