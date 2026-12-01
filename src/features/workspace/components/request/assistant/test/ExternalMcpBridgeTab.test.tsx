import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildCodexConfigSnippet,
  buildGenericMcpHttpJsonSnippet,
  buildGenericMcpJsonSnippet,
  ExternalMcpActivityCard,
  ExternalMcpBridgeTab,
  maskBearerToken,
} from '../../ExternalMcpBridgeTab';

describe('ExternalMcpBridgeTab', () => {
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

  test('masks Bearer token except last 4 characters', () => {
    expect(maskBearerToken(null)).toBe('••••••••••••');
    expect(maskBearerToken('abcdef123456')).toBe('••••••••••••3456');
  });

  test('builds Codex config.toml and Generic MCP JSON snippets with masked or revealed token', () => {
    const maskedCodex = buildCodexConfigSnippet({
      port: 41234,
      token: 'secret1234567890',
      revealToken: false,
    });
    expect(maskedCodex).toContain('http://127.0.0.1:41234/mcp');
    expect(maskedCodex).toContain('••••••••••••7890');
    expect(maskedCodex).not.toContain('secret1234567890');

    const genericSnippet = buildGenericMcpJsonSnippet({
      fetchxMcpCommandPath:
        '/Applications/FetchX.app/Contents/MacOS/fetchx-mcp',
    });
    expect(genericSnippet).toContain(
      '/Applications/FetchX.app/Contents/MacOS/fetchx-mcp',
    );
    expect(genericSnippet).not.toContain('secret1234567890');
    expect(genericSnippet).not.toContain('mcp-remote');

    const maskedHttpSnippet = buildGenericMcpHttpJsonSnippet({
      endpointUrl: 'http://127.0.0.1:41234/mcp',
      token: 'secret1234567890',
      revealToken: false,
    });
    expect(maskedHttpSnippet).toContain(
      '"serverUrl": "http://127.0.0.1:41234/mcp"',
    );
    expect(maskedHttpSnippet).toContain(
      '"Authorization": "Bearer ••••••••••••7890"',
    );
    expect(maskedHttpSnippet).toContain('"Content-Type": "application/json"');
    expect(maskedHttpSnippet).not.toContain('secret1234567890');

    const revealedHttpSnippet = buildGenericMcpHttpJsonSnippet({
      endpointUrl: 'http://127.0.0.1:41234/mcp',
      token: 'secret1234567890',
      revealToken: true,
    });
    expect(revealedHttpSnippet).toContain(
      '"Authorization": "Bearer secret1234567890"',
    );
  });

  test('renders desktop-only guard when not running in Fetchx Desktop', () => {
    const html = renderToStaticMarkup(
      createElement(ExternalMcpBridgeTab, {
        isDesktop: false,
        isDialogOpen: true,
        bridgeStatus: {
          enabled: false,
          port: null,
          endpointUrl: null,
          token: null,
          mcpBridgeConfigPath: null,
          fetchxMcpCommandPath: null,
          lastError: null,
          epoch: 0,
          protocolVersion: '2025-11-25',
        },
        bridgeError: null,
        isTogglingBridge: false,
        isRotatingToken: false,
        tokenRotatedNotice: false,
        onEnableBridge: () => undefined,
        onDisableBridge: () => undefined,
        onRotateToken: () => undefined,
      }),
    );

    expect(html).toContain('Open Fetchx Desktop');
    expect(html).toContain('Disabled');
    expect(html).toContain('Scoped workspace permissions (P0_TOOLS only)');
  });

  test('renders active port badge, masked token controls, and rotation notice when enabled', () => {
    const html = renderToStaticMarkup(
      createElement(ExternalMcpBridgeTab, {
        isDesktop: true,
        isDialogOpen: true,
        bridgeStatus: {
          enabled: true,
          port: 43210,
          endpointUrl: 'http://127.0.0.1:43210/mcp',
          token: 'supersecrettoken9999',
          mcpBridgeConfigPath: '~/.fetchx/mcp-bridge.json',
          fetchxMcpCommandPath: '/usr/local/bin/fetchx-mcp',
          lastError: null,
          epoch: 1,
          protocolVersion: '2025-11-25',
        },
        bridgeError: null,
        isTogglingBridge: false,
        isRotatingToken: false,
        tokenRotatedNotice: true,
        onEnableBridge: () => undefined,
        onDisableBridge: () => undefined,
        onRotateToken: () => undefined,
      }),
    );

    expect(html).toContain('Active on 127.0.0.1:43210');
    expect(html).toContain('••••••••••••9999');
    expect(html).not.toContain('supersecrettoken9999');
    expect(html).toContain('Rotate Token');
    expect(html).toContain('Token rotated');
    expect(html).toContain('Copy config.toml');
    expect(html).not.toContain('fetchx-mcp binary was not found');
  });

  test('warns when fetchx-mcp binary path is missing while bridge is enabled', () => {
    const html = renderToStaticMarkup(
      createElement(ExternalMcpBridgeTab, {
        isDesktop: true,
        isDialogOpen: true,
        bridgeStatus: {
          enabled: true,
          port: 43210,
          endpointUrl: 'http://127.0.0.1:43210/mcp',
          token: 'supersecrettoken9999',
          mcpBridgeConfigPath: '~/.fetchx/mcp-bridge.json',
          fetchxMcpCommandPath: null,
          lastError: null,
          epoch: 1,
          protocolVersion: '2025-11-25',
        },
        bridgeError: null,
        isTogglingBridge: false,
        isRotatingToken: false,
        tokenRotatedNotice: false,
        onEnableBridge: () => undefined,
        onDisableBridge: () => undefined,
        onRotateToken: () => undefined,
        defaultClientTab: 'generic',
      }),
    );

    expect(html).toContain('fetchx-mcp binary was not found on this machine');
  });

  test('renders ExternalMcpActivityCard with Open and Undo actions', () => {
    const html = renderToStaticMarkup(
      createElement(ExternalMcpActivityCard, {
        activity: {
          id: 'req-1',
          workspaceId: 'ws-1',
          toolName: 'requests.create_draft',
          safeMessage: '&quot;Create Order&quot;',
          objectId: 'draft-1',
          mutationCount: 1,
          timestampMs: 1700000000000,
        },
        canOpenObject: true,
        canUndo: true,
        onOpenObject: () => undefined,
        onUndo: () => undefined,
        onDismiss: () => undefined,
      }),
    );

    expect(html).toContain('External MCP');
    expect(html).toContain('requests.create_draft');
    expect(html).toContain('1 workspace change');
    expect(html).toContain('Open');
    expect(html).toContain('Undo external change');
  });
});
