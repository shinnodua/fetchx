import { executeRestApiCall } from '../../../services/api';
import { useWorkspaceStore } from '../../../store';
import {
  type CredentialSlot,
  normalizeApprovedNetworkOrRpc,
  normalizeApprovedOrigin,
  useCredentialBindingStore,
} from '../../../store/security/useCredentialBindingStore';
import { isRestMethod } from '../constants';
import type { EnvironmentVariable, RequestItem } from '../types';
import { redactSensitiveData } from '../utils/environment';

export interface PendingCredentialReview {
  workspaceId: string;
  objectId: string;
  requestName: string;
  requestType: string;
  target: string;
  approvedOrigin: string;
  approvedNetworkOrRpc: string;
  missingSlots: readonly CredentialSlot[];
  reason: string;
}

export type ProtectedSendGateResult =
  | { allowed: true }
  | { allowed: false; review: PendingCredentialReview };

export function verifyProtectedSendGate(params: {
  workspaceId: string;
  request: RequestItem;
  resolvedRequest: RequestItem;
  isProtected: boolean;
  boundSlots: readonly CredentialSlot[];
  customRpcUrl?: string;
}): ProtectedSendGateResult {
  if (!params.isProtected) return { allowed: true };

  const isRest = isRestMethod(params.resolvedRequest.type);
  const approvedOrigin = isRest
    ? normalizeApprovedOrigin(params.resolvedRequest.target)
    : '';
  const approvedNetworkOrRpc = normalizeApprovedNetworkOrRpc(
    params.resolvedRequest.type,
    params.resolvedRequest.network,
    params.resolvedRequest.customRpcId,
    params.customRpcUrl,
  );
  const makeReview = (
    missingSlots: readonly CredentialSlot[],
    reason: string,
  ): ProtectedSendGateResult => ({
    allowed: false,
    review: {
      workspaceId: params.workspaceId,
      objectId: params.request.id,
      requestName: params.request.name,
      requestType: params.resolvedRequest.type,
      target: params.resolvedRequest.target,
      approvedOrigin,
      approvedNetworkOrRpc,
      missingSlots,
      reason,
    },
  });

  if ((isRest && !approvedOrigin) || (!isRest && !approvedNetworkOrRpc)) {
    return makeReview(
      params.boundSlots,
      isRest
        ? 'Protected REST requests require a concrete http(s) origin before sending.'
        : 'Protected Web3 requests require an approved network or RPC before sending.',
    );
  }

  const check = useCredentialBindingStore
    .getState()
    .verifyProtectedSendAuthority({
      workspaceId: params.workspaceId,
      objectId: params.request.id,
      protectedSlots: params.boundSlots,
      approvedOrigin,
      approvedNetworkOrRpc,
    });
  if (!check.allowed) {
    return makeReview(
      check.missingSlots,
      check.reason ??
        'Local credential binding is missing or does not match the current destination/network.',
    );
  }
  return { allowed: true };
}

export const useRunRestRequest = () => {
  const { updateActiveRequest, addLog } = useWorkspaceStore();

  const runRestRequest = async (
    resolvedRequest: RequestItem,
    redactedRequest: RequestItem,
    activeTabId: string,
    activeVariables: EnvironmentVariable[],
    start: number,
    protectedSend = false,
  ) => {
    if (!resolvedRequest.target) {
      throw new Error('URL / Endpoint is required.');
    }

    addLog(
      activeTabId,
      `Sending HTTP ${resolvedRequest.type} request to: ${redactedRequest.target}`,
    );

    const { statusText, data, proxied } = await executeRestApiCall(
      resolvedRequest.type,
      resolvedRequest.target,
      resolvedRequest.headers || [],
      resolvedRequest.queryParams || [],
      resolvedRequest.body || '',
      resolvedRequest.bodyType || 'raw',
      resolvedRequest.formData || [],
      { protectedSend },
    );

    const duration = Date.now() - start;
    const redactedData = redactSensitiveData(data, activeVariables);
    if (proxied) {
      addLog(
        activeTabId,
        'Direct browser request was blocked. Retried through Fetchx proxy.',
      );
    }
    addLog(activeTabId, `HTTP status received: ${statusText}`);

    updateActiveRequest({
      response: {
        status: statusText,
        data: redactedData,
        duration,
        logs: [
          `[${new Date().toLocaleTimeString()}] Response received.`,
          `[${new Date().toLocaleTimeString()}] Status: ${statusText}`,
          `[${new Date().toLocaleTimeString()}] Duration: ${duration}ms`,
        ],
      },
    });
  };

  return { runRestRequest };
};
