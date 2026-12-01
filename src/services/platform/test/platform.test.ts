import { describe, expect, mock, test } from 'bun:test';

import {
  discoverLocalAiAgents,
  getDesktopDownloadDevicePlatform,
  localAiAgentCommandNames,
  openBrowserDownloadWindow,
} from '../platform';

describe('platform utilities', () => {
  test('detects macOS devices for desktop downloads', () => {
    expect(
      getDesktopDownloadDevicePlatform({
        platform: 'MacIntel',
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
        maxTouchPoints: 0,
      }),
    ).toBe('mac');
  });

  test('does not treat iOS devices as macOS downloads', () => {
    expect(
      getDesktopDownloadDevicePlatform({
        platform: 'iPhone',
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        maxTouchPoints: 5,
      }),
    ).toBe('other');
  });

  test('does not treat iPadOS desktop-mode browser as macOS', () => {
    expect(
      getDesktopDownloadDevicePlatform({
        platform: 'MacIntel',
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15',
        maxTouchPoints: 5,
      }),
    ).toBe('other');
  });

  test('detects Windows devices for desktop downloads', () => {
    expect(
      getDesktopDownloadDevicePlatform({
        platform: 'Win32',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      }),
    ).toBe('windows');
  });

  test('opens a browser download window during the user interaction', () => {
    const downloadWindow = { opener: null } as Window;
    const openWindow = mock(() => downloadWindow);

    expect(openBrowserDownloadWindow(openWindow)).toBe(downloadWindow);
    expect(openWindow).toHaveBeenCalledWith('', '_blank');
    expect(downloadWindow.opener).toBeNull();
  });

  test('explains how to unblock browser download windows', () => {
    expect(() => openBrowserDownloadWindow(() => null)).toThrow(
      'Your browser blocked the download window. Allow pop-ups for this site and try again.',
    );
  });

  test('does not discover local AI agents in the web app shell', async () => {
    expect(await discoverLocalAiAgents()).toEqual([]);
  });

  test('uses the desktop command names registered by the local-agent bridge', () => {
    expect(localAiAgentCommandNames).toEqual({
      discover: 'discover_ai_agents',
      discoverModels: 'discover_ai_agent_models',
    });
  });

  test('rejects executeNativeHttpRequest when running in web app shell', async () => {
    const { executeNativeHttpRequest } = await import('../platform');
    expect(
      executeNativeHttpRequest({
        url: 'https://api.pilauncher.org/v1/public/servers/community',
      }),
    ).rejects.toThrow(
      'Native HTTP requests are only available in the desktop app.',
    );
  });

  test('registers exact MCP assistant Tauri command names and fails closed on web', async () => {
    const {
      mcpAssistantCommandNames,
      startMcpAssistantSession,
      runMcpAssistantTurn,
      submitMcpAssistantToolResults,
      stopMcpAssistantSession,
      revokeMcpAssistantScope,
    } = await import('../platform');

    expect(mcpAssistantCommandNames).toEqual({
      startSession: 'start_mcp_assistant_session',
      runTurn: 'run_mcp_assistant_turn',
      submitToolResults: 'submit_mcp_assistant_tool_results',
      stopSession: 'stop_mcp_assistant_session',
      revokeScope: 'revoke_mcp_assistant_scope',
    });

    await expect(
      startMcpAssistantSession({ agentId: 'cli:codex', workspaceId: 'ws-1' }),
    ).rejects.toThrow(
      'MCP assistant sessions are only available in the desktop app.',
    );
    await expect(
      runMcpAssistantTurn({ sessionId: 's-1', epoch: 1, prompt: 'hi' }),
    ).rejects.toThrow(
      'MCP assistant sessions are only available in the desktop app.',
    );
    await expect(
      submitMcpAssistantToolResults({
        sessionId: 's-1',
        epoch: 1,
        results: [],
      }),
    ).rejects.toThrow(
      'MCP assistant sessions are only available in the desktop app.',
    );
    await expect(
      stopMcpAssistantSession({ sessionId: 's-1', epoch: 1 }),
    ).rejects.toThrow(
      'MCP assistant sessions are only available in the desktop app.',
    );
    await expect(
      revokeMcpAssistantScope({ workspaceId: 'ws-1' }),
    ).rejects.toThrow(
      'MCP assistant sessions are only available in the desktop app.',
    );
  });

  test('registers exact External MCP Bridge commands/event and fails closed on web', async () => {
    const {
      externalMcpBridgeCommandNames,
      externalMcpToolCallEventName,
      getExternalMcpBridgeStatus,
      enableExternalMcpBridge,
      disableExternalMcpBridge,
      rotateExternalMcpBridgeToken,
      submitExternalMcpToolResult,
      listenExternalMcpToolCall,
    } = await import('../platform');

    expect(externalMcpBridgeCommandNames).toEqual({
      getStatus: 'get_external_mcp_bridge_status',
      enable: 'enable_external_mcp_bridge',
      disable: 'disable_external_mcp_bridge',
      rotateToken: 'rotate_external_mcp_bridge_token',
      submitToolResult: 'submit_external_mcp_tool_result',
    });
    expect(externalMcpToolCallEventName).toBe('mcp-external-tool-call');

    await expect(getExternalMcpBridgeStatus()).rejects.toThrow(
      'External MCP Bridge is only available in the desktop app.',
    );
    await expect(enableExternalMcpBridge()).rejects.toThrow(
      'External MCP Bridge is only available in the desktop app.',
    );
    await expect(disableExternalMcpBridge()).rejects.toThrow(
      'External MCP Bridge is only available in the desktop app.',
    );
    await expect(rotateExternalMcpBridgeToken()).rejects.toThrow(
      'External MCP Bridge is only available in the desktop app.',
    );
    await expect(
      submitExternalMcpToolResult({
        requestId: 'req-1',
        isError: false,
        content: { ok: true },
      }),
    ).rejects.toThrow(
      'External MCP Bridge is only available in the desktop app.',
    );

    const unlisten = await listenExternalMcpToolCall(() => undefined);
    expect(typeof unlisten).toBe('function');
    expect(() => unlisten()).not.toThrow();
  });
});
