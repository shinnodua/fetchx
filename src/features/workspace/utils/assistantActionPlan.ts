import type { CollectionItem, RequestItem } from '../types';

type KeyValuePair = { key: string; value: string };

import type {
  AiAgentStructuredResponse,
  AiRequestDraft,
} from './aiAgentRequest';
import { findRequestByKeyword } from './assistantRequestSearch';

const PLACEHOLDER_REGEX = /\{\{\s*[^{}]+\s*\}\}/;

export function isRedactionMarker(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed === '[REDACTED]' ||
    trimmed === '{{REDACTED}}' ||
    trimmed === '***' ||
    trimmed === '••••' ||
    trimmed.includes('[REDACTED]') ||
    trimmed.includes('{{REDACTED}}')
  );
}

function mergeKeyValuePairs(
  existing: readonly KeyValuePair[] | undefined,
  incoming: readonly KeyValuePair[] | undefined,
  caseInsensitiveKey: boolean,
): KeyValuePair[] | undefined {
  if (incoming === undefined) return existing ? [...existing] : undefined;

  const normalizeKey = (k: string) =>
    caseInsensitiveKey ? k.trim().toLowerCase() : k.trim();
  const existingByKey = new Map<string, KeyValuePair>();
  for (const item of existing ?? []) {
    existingByKey.set(normalizeKey(item.key), item);
  }

  const merged: KeyValuePair[] = [];
  const seenKeys = new Set<string>();

  for (const item of incoming) {
    const normKey = normalizeKey(item.key);
    seenKeys.add(normKey);
    const prev = existingByKey.get(normKey);
    if (isRedactionMarker(item.value)) {
      if (prev) merged.push({ ...prev });
      continue;
    }
    merged.push({ key: item.key, value: item.value });
  }

  for (const item of existing ?? []) {
    const normKey = normalizeKey(item.key);
    if (
      !seenKeys.has(normKey) &&
      (PLACEHOLDER_REGEX.test(item.key) || PLACEHOLDER_REGEX.test(item.value))
    ) {
      merged.push({ ...item });
    }
  }

  return merged;
}

function mergeArgs(
  existing: Record<string, string> | undefined,
  incoming: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (incoming === undefined) return existing ? { ...existing } : undefined;
  const merged: Record<string, string> = { ...(existing ?? {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (isRedactionMarker(value)) continue;
    merged[key] = value;
  }
  return merged;
}

function pickStringField(
  existingValue: string | undefined,
  incomingValue: string | undefined,
): string | undefined {
  if (incomingValue === undefined) return existingValue;
  if (isRedactionMarker(incomingValue)) return existingValue;
  if (
    existingValue &&
    PLACEHOLDER_REGEX.test(existingValue) &&
    !incomingValue.trim()
  ) {
    return existingValue;
  }
  return incomingValue;
}

/**
 * Patches RequestItem fields individually while preserving protected
 * placeholders and missing fields, never overwriting with redaction markers.
 */
export function mergeSafeRequestPatch(
  existing: RequestItem,
  patch: Partial<RequestItem>,
): RequestItem {
  return {
    ...existing,
    name: pickStringField(existing.name, patch.name) ?? existing.name,
    type: pickStringField(existing.type, patch.type) ?? existing.type,
    target: pickStringField(existing.target, patch.target) ?? existing.target,
    body: pickStringField(existing.body, patch.body),
    bodyType: patch.bodyType !== undefined ? patch.bodyType : existing.bodyType,
    network: pickStringField(existing.network, patch.network),
    abi: pickStringField(existing.abi, patch.abi),
    functionName: pickStringField(existing.functionName, patch.functionName),
    customRpcId: pickStringField(existing.customRpcId, patch.customRpcId),
    headers: mergeKeyValuePairs(existing.headers, patch.headers, true),
    queryParams: mergeKeyValuePairs(
      existing.queryParams,
      patch.queryParams,
      false,
    ),
    formData: mergeKeyValuePairs(existing.formData, patch.formData, false),
    args: mergeArgs(existing.args, patch.args),
  };
}

export interface AssistantWorkspaceSnapshot {
  activeRequest: RequestItem | null;
  collections: CollectionItem[];
  revisionsById?: Readonly<Record<string, number>>;
}

export type AssistantActionPlan =
  | {
      kind: 'create_request';
      collectionName?: string;
      request: AiRequestDraft;
    }
  | {
      kind: 'update_request';
      objectId: string;
      expectedRevision: number;
      request: AiRequestDraft;
    }
  | { kind: 'create_collection'; collectionName: string }
  | {
      kind: 'rename_collection';
      collectionId: string;
      name: string;
      expectedRevision: number;
    }
  | {
      kind: 'save_request_to_collection';
      collectionName: string;
      requestId: string;
      expectedRevision: number;
    }
  | { kind: 'filter_requests'; keyword: string }
  | { kind: 'open_request'; keyword: string; requestId: string }
  | { kind: 'request_not_found'; keyword: string }
  | { kind: 'none' };

export interface AssistantActionPlanResult {
  plan: AssistantActionPlan;
  createdRequest: boolean;
}

const noAction: AssistantActionPlanResult = {
  plan: { kind: 'none' },
  createdRequest: false,
};

export function createAssistantActionPlan(
  response: AiAgentStructuredResponse,
  snapshot: AssistantWorkspaceSnapshot,
): AssistantActionPlanResult {
  const collectionName = response.collection?.name;

  switch (response.action) {
    case 'create_request':
      return response.request
        ? {
            plan: {
              kind: 'create_request',
              request: response.request,
              collectionName,
            },
            createdRequest: true,
          }
        : noAction;
    case 'update_request':
      return response.request && snapshot.activeRequest
        ? {
            plan: {
              kind: 'update_request',
              objectId: snapshot.activeRequest.id,
              expectedRevision:
                snapshot.revisionsById?.[snapshot.activeRequest.id] ?? 1,
              request: response.request,
            },
            createdRequest: false,
          }
        : noAction;
    case 'create_collection':
      return collectionName
        ? {
            plan: { kind: 'create_collection', collectionName },
            createdRequest: false,
          }
        : noAction;
    case 'create_collection_with_request':
      return collectionName && response.request
        ? {
            plan: {
              kind: 'create_request',
              request: response.request,
              collectionName,
            },
            createdRequest: true,
          }
        : noAction;
    case 'save_request_to_collection':
      return collectionName && snapshot.activeRequest
        ? {
            plan: {
              kind: 'save_request_to_collection',
              collectionName,
              requestId: snapshot.activeRequest.id,
              expectedRevision:
                snapshot.revisionsById?.[snapshot.activeRequest.id] ?? 1,
            },
            createdRequest: false,
          }
        : noAction;
    case 'search_requests': {
      const keyword = response.search?.keyword;
      return keyword
        ? {
            plan: { kind: 'filter_requests', keyword },
            createdRequest: false,
          }
        : noAction;
    }
    case 'open_request':
    case 'run_request': {
      const keyword = response.search?.keyword;
      if (!keyword) return noAction;

      const request = findRequestByKeyword(snapshot.collections, keyword);
      return request
        ? {
            plan: { kind: 'open_request', keyword, requestId: request.id },
            createdRequest: false,
          }
        : {
            plan: { kind: 'request_not_found', keyword },
            createdRequest: false,
          };
    }
    default:
      return noAction;
  }
}
