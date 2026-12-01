import type { CollectionItem, RequestItem } from '../../types';
import type {
  SafeCollectionAlias,
  SafeContext,
  SafeRequestAlias,
  SafeRequestKind,
} from './contracts';

export type SecretCategory =
  | 'private-key'
  | 'bearer-token'
  | 'basic-auth'
  | 'api-key'
  | 'generic-credential';

export interface SecretFinding {
  category: SecretCategory;
  label: string;
  hint: string;
}

export interface SecretPreflightResult {
  hasSecrets: boolean;
  findings: readonly SecretFinding[];
}

interface SecretPatternRule {
  category: SecretCategory;
  label: string;
  hint: string;
  pattern: RegExp;
}

const SECRET_PATTERN_RULES: readonly SecretPatternRule[] = [
  {
    category: 'private-key',
    label: 'PEM Private Key',
    hint: 'Remove the private key block or replace it with a local environment variable.',
    pattern: /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE KEY-----/i,
  },
  {
    category: 'private-key',
    label: 'Hex Private Key',
    hint: 'Remove the 32-byte hex private key or store it in a sensitive environment variable.',
    pattern: /\b0x[a-fA-F0-9]{64}\b/,
  },
  {
    category: 'bearer-token',
    label: 'Bearer Token',
    hint: 'Replace the literal Bearer token with a {{variable}} placeholder.',
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
  },
  {
    category: 'basic-auth',
    label: 'Basic Auth Credential',
    hint: 'Replace the literal Basic credential with a {{variable}} placeholder.',
    pattern: /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/i,
  },
  {
    category: 'api-key',
    label: 'Provider API Key or Token',
    hint: 'Remove the API key/token literal before sending to the assistant.',
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/,
  },
  {
    category: 'generic-credential',
    label: 'Inline Secret Assignment',
    hint: 'Avoid pasting secret/password/token values directly into the prompt.',
    pattern:
      /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|secret[_-]?key|password)\b\s*[:=]\s*['"]?[A-Za-z0-9\-._~+/]{8,}['"]?/i,
  },
];

/**
 * Runs composer secret preflight before persistence, analytics, or model send.
 * Never echoes the matched secret value in findings.
 */
export function runComposerSecretPreflight(
  input: string,
): SecretPreflightResult {
  if (!input.trim()) {
    return { hasSecrets: false, findings: [] };
  }

  const findings: SecretFinding[] = [];
  const seenCategories = new Set<string>();

  for (const rule of SECRET_PATTERN_RULES) {
    if (rule.pattern.test(input) && !seenCategories.has(rule.label)) {
      seenCategories.add(rule.label);
      findings.push({
        category: rule.category,
        label: rule.label,
        hint: rule.hint,
      });
    }
  }

  return {
    hasSecrets: findings.length > 0,
    findings,
  };
}

export const UNIFORM_PROTECTED_POLICY_ERROR_CODE = 'PROTECTED_POLICY_DENIED';
export const UNIFORM_PROTECTED_POLICY_ERROR =
  'Operation blocked by local credential and environment policy.';

export interface UniformProtectedPolicyError {
  code: typeof UNIFORM_PROTECTED_POLICY_ERROR_CODE;
  message: typeof UNIFORM_PROTECTED_POLICY_ERROR;
}

/**
 * Returns an identical, fixed error regardless of whether a placeholder or
 * environment variable is missing, existing, sensitive, or locked.
 * Prevents membership-oracle probing.
 */
export function getUniformProtectedPolicyError(): UniformProtectedPolicyError {
  return {
    code: UNIFORM_PROTECTED_POLICY_ERROR_CODE,
    message: UNIFORM_PROTECTED_POLICY_ERROR,
  };
}

export function classifySafeRequestKind(type: string): SafeRequestKind {
  const normalized = type.trim().toUpperCase();
  if (normalized === 'READ') return 'contract-read';
  if (normalized === 'WRITE') return 'contract-write';
  if (normalized === 'SEND') return 'transfer';
  if (
    normalized === 'GET' ||
    normalized === 'POST' ||
    normalized === 'PUT' ||
    normalized === 'PATCH' ||
    normalized === 'DELETE' ||
    normalized === 'HEAD' ||
    normalized === 'OPTIONS'
  ) {
    return 'rest';
  }
  return 'unknown';
}

export function projectSafeCollectionAlias(
  collection: CollectionItem,
  index: number,
): SafeCollectionAlias {
  return {
    handle: `col_${index + 1}`,
    alias: `Collection ${index + 1}`,
    requestCount: collection.requests.length,
  };
}

export function projectSafeRequestAlias(
  request: RequestItem,
  index: number,
  collectionHandle: string | null,
  revision: number = 1,
): SafeRequestAlias {
  return {
    handle: `req_${index + 1}`,
    alias: `Request ${index + 1}`,
    kind: classifySafeRequestKind(request.type),
    collectionHandle,
    revision,
  };
}

export function projectSafeContext(params: {
  collections: readonly CollectionItem[];
  draftRequests?: readonly RequestItem[];
  activeObjectId: string | null;
  revisionsById?: Readonly<Record<string, number>>;
}): SafeContext {
  const safeCollections: SafeCollectionAlias[] = [];
  const safeRequests: SafeRequestAlias[] = [];
  let activeObjectHandle: string | null = null;
  let activeRequestKind: SafeRequestKind | null = null;
  let hasResponse = false;
  let hasLogs = false;
  let requestCounter = 0;

  params.collections.forEach((collection, colIdx) => {
    const colAlias = projectSafeCollectionAlias(collection, colIdx);
    safeCollections.push(colAlias);

    for (const request of collection.requests) {
      const reqAlias = projectSafeRequestAlias(
        request,
        requestCounter,
        colAlias.handle,
        params.revisionsById?.[request.id] ?? 1,
      );
      requestCounter += 1;
      safeRequests.push(reqAlias);

      if (request.id === params.activeObjectId) {
        activeObjectHandle = reqAlias.handle;
        activeRequestKind = reqAlias.kind;
        hasResponse = Boolean(request.response);
        hasLogs = Boolean(request.response?.logs?.length);
      }
    }
  });

  for (const draft of params.draftRequests ?? []) {
    const reqAlias = projectSafeRequestAlias(
      draft,
      requestCounter,
      null,
      params.revisionsById?.[draft.id] ?? 1,
    );
    requestCounter += 1;
    safeRequests.push(reqAlias);

    if (draft.id === params.activeObjectId) {
      activeObjectHandle = reqAlias.handle;
      activeRequestKind = reqAlias.kind;
      hasResponse = Boolean(draft.response);
      hasLogs = Boolean(draft.response?.logs?.length);
    }
  }

  return {
    workspaceAlias: 'workspace_current',
    activeObjectHandle,
    activeRequestKind,
    hasResponse,
    hasLogs,
    collections: safeCollections,
    requests: safeRequests,
  };
}
