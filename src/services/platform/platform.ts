import type {
  DesktopUpdate,
  ExternalMcpBridgeStatus,
  ExternalMcpToolCallEvent,
  GitHubAuthToken,
  LocalAiAgent,
  LocalAiAgentModel,
  McpSessionInfo,
  McpSessionTermination,
  McpTurnOutcome,
  NativeHttpRequestPayload,
  NativeHttpResponsePayload,
  OpenTextFileOptions,
  RevokeMcpScopeInput,
  RunMcpTurnInput,
  SaveTextFileOptions,
  StartMcpSessionInput,
  StopMcpSessionInput,
  SubmitExternalMcpToolResultInput,
  SubmitMcpToolResultsInput,
} from './types';

export type DesktopDownloadDevicePlatform = 'mac' | 'windows' | 'other';

export const localAiAgentCommandNames = {
  discover: 'discover_ai_agents',
  discoverModels: 'discover_ai_agent_models',
} as const;

export const mcpAssistantCommandNames = {
  startSession: 'start_mcp_assistant_session',
  runTurn: 'run_mcp_assistant_turn',
  submitToolResults: 'submit_mcp_assistant_tool_results',
  stopSession: 'stop_mcp_assistant_session',
  revokeScope: 'revoke_mcp_assistant_scope',
} as const;

export const externalMcpBridgeCommandNames = {
  getStatus: 'get_external_mcp_bridge_status',
  enable: 'enable_external_mcp_bridge',
  disable: 'disable_external_mcp_bridge',
  rotateToken: 'rotate_external_mcp_bridge_token',
  submitToolResult: 'submit_external_mcp_tool_result',
} as const;

export const externalMcpToolCallEventName = 'mcp-external-tool-call';

interface DesktopDownloadNavigator {
  maxTouchPoints?: number;
  platform?: string;
  userAgent?: string;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const isDesktopApp = () =>
  typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

export function openBrowserDownloadWindow(
  openWindow: (
    url?: string,
    target?: string,
  ) => Window | null = window.open.bind(window),
) {
  const downloadWindow = openWindow('', '_blank');
  if (!downloadWindow) {
    throw new Error(
      'Your browser blocked the download window. Allow pop-ups for this site and try again.',
    );
  }

  downloadWindow.opener = null;
  return downloadWindow;
}

export const getDesktopDownloadDevicePlatform = (
  navigatorSource: DesktopDownloadNavigator | undefined = typeof navigator ===
  'undefined'
    ? undefined
    : navigator,
): DesktopDownloadDevicePlatform => {
  if (!navigatorSource) return 'other';

  const platform = navigatorSource.platform?.toLowerCase() || '';
  const userAgent = navigatorSource.userAgent?.toLowerCase() || '';
  const maxTouchPoints = navigatorSource.maxTouchPoints || 0;
  const isIosDevice =
    /iphone|ipad|ipod/.test(userAgent) ||
    (platform === 'macintel' && maxTouchPoints > 1);

  if (
    !isIosDevice &&
    (platform.startsWith('mac') || userAgent.includes('macintosh'))
  ) {
    return 'mac';
  }

  if (platform.startsWith('win') || userAgent.includes('windows')) {
    return 'windows';
  }

  return 'other';
};

export async function openExternalUrl(url: string) {
  if (isDesktopApp()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }

  window.open(url, '_blank', 'noreferrer');
}

export async function saveTextFile(
  content: string,
  options: SaveTextFileOptions,
) {
  if (isDesktopApp()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await save({
      defaultPath: options.defaultPath,
      filters: [{ name: options.name, extensions: options.extensions }],
    });
    if (!path) return false;
    await writeTextFile(path, content);
    return true;
  }

  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = options.defaultPath;
  link.click();
  URL.revokeObjectURL(url);
  return true;
}

export async function openTextFile(options: OpenTextFileOptions) {
  if (!isDesktopApp()) return null;

  const [{ open }, { readTextFile }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: options.name, extensions: options.extensions }],
  });
  return typeof path === 'string' ? readTextFile(path) : null;
}

export async function checkForDesktopUpdate(): Promise<DesktopUpdate | null> {
  if (!isDesktopApp()) return null;

  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (!update) return null;

  return {
    version: update.version,
    notes: update.body,
    publishedAt: update.date,
    downloadAndInstall: async (onProgress) => {
      let downloaded = 0;
      let total: number | null = null;
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? null;
          onProgress?.(total ? 0 : null);
          return;
        }
        if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          onProgress?.(total ? Math.min(downloaded / total, 1) : null);
          return;
        }
        onProgress?.(1);
      });
    },
  };
}

export async function relaunchDesktopApp() {
  if (!isDesktopApp()) return;
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

export async function saveGitHubCredential(
  credentialKey: string,
  token: string,
) {
  if (!isDesktopApp()) {
    throw new Error('GitHub workspaces are available in the desktop app.');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('save_github_credential', { credentialKey, token });
}

export async function readGitHubCredential(credentialKey: string) {
  if (!isDesktopApp()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('read_github_credential', {
    credentialKey,
  });
}

export async function removeGitHubCredential(credentialKey: string) {
  if (!isDesktopApp()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('remove_github_credential', { credentialKey });
}

export async function refreshGitHubToken(
  clientId: string,
  refreshToken: string,
): Promise<GitHubAuthToken> {
  if (!isDesktopApp()) {
    throw new Error('GitHub token refresh is available in the desktop app.');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<GitHubAuthToken>('refresh_github_token', {
    clientId,
    refreshToken,
  });
}

export async function discoverLocalAiAgents(): Promise<LocalAiAgent[]> {
  if (!isDesktopApp()) return [];

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LocalAiAgent[]>(localAiAgentCommandNames.discover);
}

export async function discoverLocalAiAgentModels(
  agentId: string,
): Promise<LocalAiAgentModel[]> {
  if (!isDesktopApp()) return [];

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<LocalAiAgentModel[]>(localAiAgentCommandNames.discoverModels, {
    agentId,
  });
}

export async function executeNativeHttpRequest(
  request: NativeHttpRequestPayload,
): Promise<NativeHttpResponsePayload> {
  if (!isDesktopApp()) {
    throw new Error(
      'Native HTTP requests are only available in the desktop app.',
    );
  }

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<NativeHttpResponsePayload>('execute_native_http_request', {
    request,
  });
}

async function invokeDesktopMcpCommand<TResult, TInput>(
  command: string,
  input: TInput,
): Promise<TResult> {
  if (!isDesktopApp()) {
    throw new Error(
      'MCP assistant sessions are only available in the desktop app.',
    );
  }

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<TResult>(command, { input });
}

export async function startMcpAssistantSession(
  input: StartMcpSessionInput,
): Promise<McpSessionInfo> {
  return invokeDesktopMcpCommand<McpSessionInfo, StartMcpSessionInput>(
    mcpAssistantCommandNames.startSession,
    input,
  );
}

export async function runMcpAssistantTurn(
  input: RunMcpTurnInput,
): Promise<McpTurnOutcome> {
  return invokeDesktopMcpCommand<McpTurnOutcome, RunMcpTurnInput>(
    mcpAssistantCommandNames.runTurn,
    input,
  );
}

export async function submitMcpAssistantToolResults(
  input: SubmitMcpToolResultsInput,
): Promise<McpTurnOutcome> {
  return invokeDesktopMcpCommand<McpTurnOutcome, SubmitMcpToolResultsInput>(
    mcpAssistantCommandNames.submitToolResults,
    input,
  );
}

export async function stopMcpAssistantSession(
  input: StopMcpSessionInput,
): Promise<McpSessionTermination> {
  return invokeDesktopMcpCommand<McpSessionTermination, StopMcpSessionInput>(
    mcpAssistantCommandNames.stopSession,
    input,
  );
}

export async function revokeMcpAssistantScope(
  input: RevokeMcpScopeInput,
): Promise<McpSessionTermination[]> {
  return invokeDesktopMcpCommand<McpSessionTermination[], RevokeMcpScopeInput>(
    mcpAssistantCommandNames.revokeScope,
    input,
  );
}

async function invokeExternalMcpBridgeCommand<TResult>(
  command: string,
  args?: Record<string, unknown>,
): Promise<TResult> {
  if (!isDesktopApp()) {
    throw new Error(
      'External MCP Bridge is only available in the desktop app.',
    );
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<TResult>(command, args);
}

export function getExternalMcpBridgeStatus(): Promise<ExternalMcpBridgeStatus> {
  return invokeExternalMcpBridgeCommand<ExternalMcpBridgeStatus>(
    externalMcpBridgeCommandNames.getStatus,
  );
}

export function enableExternalMcpBridge(): Promise<ExternalMcpBridgeStatus> {
  return invokeExternalMcpBridgeCommand<ExternalMcpBridgeStatus>(
    externalMcpBridgeCommandNames.enable,
  );
}

export function disableExternalMcpBridge(): Promise<ExternalMcpBridgeStatus> {
  return invokeExternalMcpBridgeCommand<ExternalMcpBridgeStatus>(
    externalMcpBridgeCommandNames.disable,
  );
}

export function rotateExternalMcpBridgeToken(): Promise<ExternalMcpBridgeStatus> {
  return invokeExternalMcpBridgeCommand<ExternalMcpBridgeStatus>(
    externalMcpBridgeCommandNames.rotateToken,
  );
}

export function submitExternalMcpToolResult(
  input: SubmitExternalMcpToolResultInput,
): Promise<void> {
  return invokeExternalMcpBridgeCommand<void>(
    externalMcpBridgeCommandNames.submitToolResult,
    { input },
  );
}

export async function listenExternalMcpToolCall(
  handler: (event: ExternalMcpToolCallEvent) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ExternalMcpToolCallEvent>(
    externalMcpToolCallEventName,
    (event) => {
      handler(event.payload);
    },
  );
}
