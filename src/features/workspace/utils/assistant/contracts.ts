export type AssistantCapability =
  | 'context:read-safe'
  | 'collection:list-safe'
  | 'request:search-local'
  | 'request:open'
  | 'draft:create'
  | 'draft:patch'
  | 'curl:parse'
  | 'collection:create'
  | 'collection:save-draft'
  | 'ui:navigate-safe';

export type AssistantSessionState =
  | 'ready'
  | 'running'
  | 'waiting-for-user'
  | 'completed'
  | 'stopped'
  | 'expired'
  | 'disconnected'
  | 'revoked'
  | 'failed';

export const TERMINAL_SESSION_STATES: ReadonlySet<AssistantSessionState> =
  new Set([
    'completed',
    'stopped',
    'expired',
    'disconnected',
    'revoked',
    'failed',
  ]);

export * from './decisions';

export const ACTIVE_PROCESSING_CAP_MS = 120_000;
export const MAX_TOOL_STRING_LENGTH = 16_384;
export const MAX_TOOL_ARRAY_LENGTH = 100;
export const MAX_TOOL_DEPTH = 6;

export interface AssistantSession {
  sessionId: string;
  taskId: string;
  workspaceId: string;
  epoch: number;
  runtimeProfileId: string;
  runtimeVersion: string;
  grantedCapabilities: readonly AssistantCapability[];
  state: AssistantSessionState;
  createdAtMs: number;
  activeDeadlineMs: number;
}

export function isTerminalSessionState(state: AssistantSessionState): boolean {
  return TERMINAL_SESSION_STATES.has(state);
}

export function createAssistantSession(params: {
  sessionId: string;
  taskId: string;
  workspaceId: string;
  runtimeProfileId: string;
  runtimeVersion: string;
  grantedCapabilities: readonly AssistantCapability[];
  nowMs?: number;
  epoch?: number;
}): AssistantSession {
  const nowMs = params.nowMs ?? Date.now();
  return {
    sessionId: params.sessionId,
    taskId: params.taskId,
    workspaceId: params.workspaceId,
    epoch: params.epoch ?? 1,
    runtimeProfileId: params.runtimeProfileId,
    runtimeVersion: params.runtimeVersion,
    grantedCapabilities: [...params.grantedCapabilities],
    state: 'ready',
    createdAtMs: nowMs,
    activeDeadlineMs: nowMs + ACTIVE_PROCESSING_CAP_MS,
  };
}

export function revokeAssistantSession(
  session: AssistantSession,
  reason: 'stopped' | 'revoked' | 'disconnected' | 'expired' = 'revoked',
): AssistantSession {
  if (isTerminalSessionState(session.state)) {
    return session;
  }
  return {
    ...session,
    epoch: session.epoch + 1,
    state: reason,
  };
}

export function verifySessionEpoch(
  session: AssistantSession,
  expectedEpoch: number,
  nowMs: number = Date.now(),
): boolean {
  if (isTerminalSessionState(session.state)) return false;
  if (session.epoch !== expectedEpoch) return false;
  if (nowMs > session.activeDeadlineMs && session.state === 'running') {
    return false;
  }
  return true;
}

export type SafeRequestKind =
  | 'rest'
  | 'contract-read'
  | 'contract-write'
  | 'transfer'
  | 'unknown';

export interface SafeCollectionAlias {
  handle: string;
  alias: string;
  requestCount: number;
}

export interface SafeRequestAlias {
  handle: string;
  alias: string;
  kind: SafeRequestKind;
  collectionHandle: string | null;
  revision: number;
}

/**
 * Model-safe workspace context containing only opaque handles, safe aliases,
 * boolean presence indicators, and request kinds — zero raw names, URLs,
 * headers, bodies, args, or environment variables.
 */
export interface SafeContext {
  workspaceAlias: string;
  activeObjectHandle: string | null;
  activeRequestKind: SafeRequestKind | null;
  hasResponse: boolean;
  hasLogs: boolean;
  collections: readonly SafeCollectionAlias[];
  requests: readonly SafeRequestAlias[];
}

export const ALLOWED_MCP_TOOL_NAMES = [
  'ui.get_context',
  'collections.list',
  'requests.search',
  'requests.open',
  'requests.create_draft',
  'requests.patch_draft',
  'requests.import_curl',
  'collections.create',
  'collections.rename',
  'requests.save_to_collection',
  'ui.show_request_section',
  'ui.show_response',
  'ui.show_logs',
  'ui.show_search',
] as const;

export type AssistantToolName = (typeof ALLOWED_MCP_TOOL_NAMES)[number];

const ALLOWED_TOOL_SET: ReadonlySet<string> = new Set(ALLOWED_MCP_TOOL_NAMES);

export interface ToolEnvelope {
  toolName: AssistantToolName;
  operationId: string;
  sessionId: string;
  taskId: string;
  workspaceId: string;
  epoch: number;
  targetHandle?: string;
  expectedRevision?: number;
  payload: Record<string, unknown>;
}

const ENVELOPE_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'toolName',
  'operationId',
  'sessionId',
  'taskId',
  'workspaceId',
  'epoch',
  'targetHandle',
  'expectedRevision',
  'payload',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkPayloadBounds(value: unknown, depth: number): string | null {
  if (depth > MAX_TOOL_DEPTH) {
    return 'Payload exceeds maximum nesting depth.';
  }
  if (typeof value === 'string') {
    if (value.length > MAX_TOOL_STRING_LENGTH) {
      return 'Payload string exceeds maximum length.';
    }
    return null;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_TOOL_ARRAY_LENGTH) {
      return 'Payload array exceeds maximum length.';
    }
    for (const item of value) {
      const err = checkPayloadBounds(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length > MAX_TOOL_ARRAY_LENGTH) {
      return 'Payload object exceeds maximum key count.';
    }
    for (const key of keys) {
      if (key.length > MAX_TOOL_STRING_LENGTH) {
        return 'Payload key exceeds maximum length.';
      }
      const err = checkPayloadBounds(value[key], depth + 1);
      if (err) return err;
    }
  }
  return null;
}

export type ToolEnvelopeValidationResult =
  | { valid: true; envelope: ToolEnvelope }
  | { valid: false; error: string };

export function validateToolEnvelope(
  raw: unknown,
): ToolEnvelopeValidationResult {
  if (!isPlainRecord(raw)) {
    return { valid: false, error: 'Tool envelope must be an object.' };
  }
  for (const key of Object.keys(raw)) {
    if (!ENVELOPE_ALLOWED_KEYS.has(key)) {
      return { valid: false, error: `Unknown envelope field: ${key}` };
    }
  }
  if (typeof raw.toolName !== 'string' || !ALLOWED_TOOL_SET.has(raw.toolName)) {
    return { valid: false, error: 'Tool is not in the fixed MCP allowlist.' };
  }
  if (
    typeof raw.operationId !== 'string' ||
    !raw.operationId ||
    typeof raw.sessionId !== 'string' ||
    !raw.sessionId ||
    typeof raw.taskId !== 'string' ||
    !raw.taskId ||
    typeof raw.workspaceId !== 'string' ||
    !raw.workspaceId ||
    typeof raw.epoch !== 'number' ||
    !Number.isInteger(raw.epoch) ||
    raw.epoch < 1
  ) {
    return { valid: false, error: 'Missing or invalid envelope authority.' };
  }
  if (raw.targetHandle !== undefined && typeof raw.targetHandle !== 'string') {
    return { valid: false, error: 'Invalid targetHandle.' };
  }
  if (
    raw.expectedRevision !== undefined &&
    (typeof raw.expectedRevision !== 'number' ||
      !Number.isInteger(raw.expectedRevision) ||
      raw.expectedRevision < 0)
  ) {
    return { valid: false, error: 'Invalid expectedRevision.' };
  }
  if (!isPlainRecord(raw.payload)) {
    return { valid: false, error: 'Envelope payload must be an object.' };
  }
  const boundsError = checkPayloadBounds(raw.payload, 1);
  if (boundsError) {
    return { valid: false, error: boundsError };
  }

  return {
    valid: true,
    envelope: {
      toolName: raw.toolName as AssistantToolName,
      operationId: raw.operationId,
      sessionId: raw.sessionId,
      taskId: raw.taskId,
      workspaceId: raw.workspaceId,
      epoch: raw.epoch,
      targetHandle: raw.targetHandle,
      expectedRevision: raw.expectedRevision,
      payload: raw.payload,
    },
  };
}

export interface ModelSafeCommandResult {
  operationId: string;
  objectHandle: string;
  revision: number;
  outcome: 'committed' | 'rejected' | 'blocked' | 'pending-decision';
  safeMessage: string;
}

export interface DomainCommandReceipt<TInversePatch = unknown> {
  operationId: string;
  objectId: string;
  objectKind: 'request' | 'collection' | 'ui';
  revision: number;
  committedAtMs: number;
  inversePatch: TInversePatch | null;
  modelProjection: ModelSafeCommandResult;
}
