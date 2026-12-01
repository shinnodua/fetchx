import type { CredentialSlot } from '../../../store/security/useCredentialBindingStore';
import { normalizeCredentialSlot } from '../../../store/security/useCredentialBindingStore';
import type { EnvironmentVariable, RequestItem } from '../types';
import { resolveVariables } from './environment';

const PLACEHOLDER_REGEX = /\{\{\s*([^{}]+?)\s*\}\}/g;

function hasProtectedPlaceholder(
  text: string,
  activeVariables: EnvironmentVariable[],
): boolean {
  if (!text) return false;

  const enabledByKey = new Map<string, EnvironmentVariable>();
  for (const variable of activeVariables) {
    const trimmedKey = variable.key.trim();
    if (variable.enabled && trimmedKey) {
      enabledByKey.set(trimmedKey, variable);
    }
  }

  PLACEHOLDER_REGEX.lastIndex = 0;
  let match = PLACEHOLDER_REGEX.exec(text);
  while (match !== null) {
    const key = match[1].trim();
    const matchedVar = enabledByKey.get(key);
    if (!matchedVar) {
      // Unresolved {{var}} placeholder fails closed as protected.
      return true;
    }
    if (matchedVar.sensitive) {
      // Sensitive variable (whether unlocked or locked/empty) is protected.
      return true;
    }
    match = PLACEHOLDER_REGEX.exec(text);
  }
  return false;
}

export function resolveRequestForExecution(
  request: RequestItem,
  activeVariables: EnvironmentVariable[],
) {
  const boundSlotSet = new Set<CredentialSlot>();
  const markIfProtected = (slot: CredentialSlot, text: string) => {
    if (hasProtectedPlaceholder(text, activeVariables)) {
      boundSlotSet.add(normalizeCredentialSlot(slot));
    }
  };

  markIfProtected('target', request.target);
  const resolvedTarget = resolveVariables(request.target, activeVariables);

  markIfProtected('body', request.body || '');
  const resolvedBody = resolveVariables(request.body || '', activeVariables);

  const resolvedHeaders = (request.headers || []).map((header) => {
    const slot: CredentialSlot = `header:${header.key.trim().toLowerCase()}`;
    markIfProtected(slot, header.key);
    markIfProtected(slot, header.value);
    return {
      key: resolveVariables(header.key, activeVariables),
      value: resolveVariables(header.value, activeVariables),
    };
  });

  const resolvedQueryParams = (request.queryParams || []).map((queryParam) => {
    const slot: CredentialSlot = `query:${queryParam.key.trim()}`;
    markIfProtected(slot, queryParam.key);
    markIfProtected(slot, queryParam.value);
    return {
      key: resolveVariables(queryParam.key, activeVariables),
      value: resolveVariables(queryParam.value, activeVariables),
    };
  });

  const resolvedFormData = (request.formData || []).map((item) => {
    const slot: CredentialSlot = `formData:${item.key.trim()}`;
    markIfProtected(slot, item.key);
    markIfProtected(slot, item.value);
    return {
      key: resolveVariables(item.key, activeVariables),
      value: resolveVariables(item.value, activeVariables),
    };
  });

  const resolvedArgs = Object.fromEntries(
    Object.entries(request.args || {}).map(([key, value]) => {
      markIfProtected(`arg:${key.trim()}`, value);
      return [key, resolveVariables(value, activeVariables)];
    }),
  );

  const boundSlots = Array.from(boundSlotSet);

  return {
    isProtected: boundSlots.length > 0,
    boundSlots,
    redacted: {
      ...request,
      target: resolvedTarget.redacted,
      body: resolvedBody.redacted,
      headers: resolvedHeaders.map((header) => ({
        key: header.key.redacted,
        value: header.value.redacted,
      })),
      queryParams: resolvedQueryParams.map((queryParam) => ({
        key: queryParam.key.redacted,
        value: queryParam.value.redacted,
      })),
      formData: resolvedFormData.map((item) => ({
        key: item.key.redacted,
        value: item.value.redacted,
      })),
      args: Object.fromEntries(
        Object.entries(resolvedArgs).map(([key, value]) => [
          key,
          value.redacted,
        ]),
      ),
    },
    resolved: {
      ...request,
      target: resolvedTarget.value,
      body: resolvedBody.value,
      headers: resolvedHeaders.map((header) => ({
        key: header.key.value,
        value: header.value.value,
      })),
      queryParams: resolvedQueryParams.map((queryParam) => ({
        key: queryParam.key.value,
        value: queryParam.value.value,
      })),
      formData: resolvedFormData.map((item) => ({
        key: item.key.value,
        value: item.value.value,
      })),
      args: Object.fromEntries(
        Object.entries(resolvedArgs).map(([key, value]) => [key, value.value]),
      ),
    },
  };
}
