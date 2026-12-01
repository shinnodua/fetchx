export interface DesktopUpdate {
  version: string;
  notes?: string;
  publishedAt?: string;
  downloadAndInstall: (
    onProgress?: (progress: number | null) => void,
  ) => Promise<void>;
}

export interface OpenTextFileOptions {
  extensions: string[];
  name: string;
}

export interface SaveTextFileOptions extends OpenTextFileOptions {
  defaultPath: string;
}

export interface LocalAiAgent {
  id: string;
  name: string;
  kind: 'cli' | 'http';
  command?: string;
  endpoint?: string;
  protocol: string;
  qualified?: boolean;
  requiresOptIn?: boolean;
  isolationLabel?: string;
  unavailableReason?: string;
}

export interface StartMcpSessionInput {
  agentId: string;
  workspaceId: string;
  model?: string;
  allowUnisolatedCli?: boolean;
}

export interface McpSessionInfo {
  sessionId: string;
  taskId: string;
  workspaceId: string;
  epoch: number;
  agentId: string;
  protocol: string;
  isolationLabel: string;
  mcpProtocolVersion: string;
  availableTools: string[];
  maxIterations: number;
  maxInputChars: number;
  maxOutputTokens: number;
  maxActiveSeconds: number;
}

export interface RunMcpTurnInput {
  sessionId: string;
  epoch: number;
  prompt: string;
  safeContext?: unknown;
  model?: string;
}

export interface ValidatedMcpToolCall {
  callId: string;
  operationId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface McpToolExecutionResult {
  callId: string;
  operationId: string;
  isError?: boolean;
  content: unknown;
}

export interface SubmitMcpToolResultsInput {
  sessionId: string;
  epoch: number;
  results: McpToolExecutionResult[];
}

export interface StopMcpSessionInput {
  sessionId: string;
  epoch?: number;
}

export interface RevokeMcpScopeInput {
  sessionId?: string;
  workspaceId?: string;
}

export type McpTurnOutcome =
  | {
      status: 'toolCallsRequired';
      sessionId: string;
      epoch: number;
      iteration: number;
      pendingToolCalls: ValidatedMcpToolCall[];
    }
  | {
      status: 'completed';
      sessionId: string;
      epoch: number;
      iteration: number;
      content: string;
    }
  | {
      status: 'stopped';
      sessionId: string;
      epoch: number;
      reason: string;
    };

export interface McpSessionTermination {
  sessionId: string;
  epoch: number;
  status: string;
  stoppedWithinMs: number;
}

export interface LocalAiAgentModel {
  id: string;
  name: string;
}

export interface AiAgentChatResult {
  content: string;
}

export interface GitHubAuthToken {
  accessToken: string;
  expiresIn?: number;
  refreshToken?: string;
  refreshTokenExpiresIn?: number;
  tokenType?: string;
  scope?: string;
}

export interface NativeHttpRequestPayload {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface NativeHttpResponsePayload {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

export interface ExternalMcpBridgeStatus {
  enabled: boolean;
  port: number | null;
  endpointUrl: string | null;
  token: string | null;
  mcpBridgeConfigPath: string | null;
  fetchxMcpCommandPath: string | null;
  lastError: string | null;
  epoch: number;
  protocolVersion: string;
}

export interface ExternalMcpToolCallEvent {
  requestId: string;
  operationId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface SubmitExternalMcpToolResultInput {
  requestId: string;
  isError: boolean;
  content: unknown;
}
