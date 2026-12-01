import { useEffect, useRef, useState } from 'react';
import type { PublicClient } from 'viem';
import { useToast } from '../../../components';
import {
  useEnvironmentStore,
  useRpcStore,
  useWorkspaceStore,
} from '../../../store';
import { useCredentialBindingStore } from '../../../store/security/useCredentialBindingStore';
import { isRestMethod } from '../constants';
import type { EnvironmentVariable, RequestItem } from '../types';
import {
  getLockedSensitiveVariableNames,
  redactSensitiveValues,
} from '../utils/environment';
import {
  createImportedRequestName,
  createPastedUrlRequestUpdate,
  parseRequestImportContent,
} from '../utils/requestImport';
import { getRequestSaveTargetCollectionId } from '../utils/requestSaveTarget';
import { resolveRequestForExecution } from '../utils/resolvedRequest';
import { getWalletErrorMessage } from '../utils/walletError';
import { useRunContractRequest } from './useRunContractRequest';
import {
  type PendingCredentialReview,
  type ProtectedSendGateResult,
  useRunRestRequest,
  verifyProtectedSendGate,
} from './useRunRestRequest';

export type { PendingCredentialReview, ProtectedSendGateResult };
export { verifyProtectedSendGate };

function getExecutionEnvContext(request: RequestItem): {
  activeVariables: EnvironmentVariable[];
  lockedSensitiveNames: string[];
} {
  const envStore = useEnvironmentStore.getState();
  const activeEnv = envStore.environments.find(
    (e) => e.id === envStore.activeEnvironmentId,
  );
  const activeVariables = activeEnv ? activeEnv.variables : [];
  const requestTexts = [
    request.target,
    request.body || '',
    ...(request.headers || []).flatMap((h) => [h.key, h.value]),
    ...(request.queryParams || []).flatMap((qp) => [qp.key, qp.value]),
    ...(request.formData || []).flatMap((fd) => [fd.key, fd.value]),
    ...Object.values(request.args || {}),
  ];
  return {
    activeVariables,
    lockedSensitiveNames: getLockedSensitiveVariableNames(
      requestTexts,
      activeVariables,
    ),
  };
}

export const useRequestRunner = (
  activeRequest: RequestItem | null,
  activeTabId: string,
  publicClient: PublicClient | undefined,
) => {
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [selectedColId, setSelectedColId] = useState('');
  const [unlockDialogOpen, setUnlockDialogOpen] = useState(false);
  const [pendingCredentialReview, setPendingCredentialReview] =
    useState<PendingCredentialReview | null>(null);

  const { collections, updateActiveRequest, addLog, saveDraft } =
    useWorkspaceStore();

  const { runRestRequest } = useRunRestRequest();
  const { runContractRequest, simulateContractRequest } =
    useRunContractRequest(publicClient);

  // Selected collection ID sync
  const prevLengthRef = useRef(collections.length);
  useEffect(() => {
    if (collections.length > 0) {
      if (collections.length > prevLengthRef.current) {
        setSelectedColId(collections[collections.length - 1].id);
      } else if (
        !selectedColId ||
        !collections.some((c) => c.id === selectedColId)
      ) {
        setSelectedColId(collections[0].id);
      }
    } else {
      setSelectedColId('');
    }
    prevLengthRef.current = collections.length;
  }, [collections, selectedColId]);

  const handleTargetPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pastedText = event.clipboardData.getData('text').trim();
    const lowerText = pastedText.toLowerCase();

    const isCurl = lowerText.startsWith('curl');
    const isFetch = lowerText.startsWith('fetch');
    const isUrl =
      lowerText.startsWith('http://') || lowerText.startsWith('https://');

    if (!isCurl && !isFetch && !isUrl) return;

    event.preventDefault();

    try {
      const parsed = parseRequestImportContent(pastedText);
      if (!parsed.target) {
        toast({
          title: 'Import Failed',
          description: 'Could not find a URL in the pasted content.',
          type: 'error',
        });
        return;
      }

      if (isUrl) {
        updateActiveRequest(
          createPastedUrlRequestUpdate(
            activeRequest?.type || 'GET',
            pastedText,
          ),
        );
        toast({
          title: 'Request Imported',
          description: 'URL, title, and query parameters updated successfully.',
          type: 'success',
        });
        return;
      }

      const parsedMethod = (parsed.type || 'GET').toUpperCase();
      const supportedMethod = isRestMethod(parsedMethod)
        ? parsedMethod
        : parsed.body
          ? 'POST'
          : 'GET';

      updateActiveRequest({
        name: createImportedRequestName(supportedMethod, parsed.target),
        type: supportedMethod,
        target: parsed.target,
        headers: parsed.headers || [],
        queryParams: parsed.queryParams || [],
        body: parsed.body || '',
        abi: '',
        functionName: '',
        args: {},
        response: null,
      });

      toast({
        title: 'Request Imported',
        description: `Imported from ${isCurl ? 'cURL' : 'fetch'} command successfully.`,
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'Import Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not parse the pasted command.',
        type: 'error',
      });
    }
  };

  const handleSaveActiveRequest = () => {
    if (!activeRequest) return;

    const targetCol = getRequestSaveTargetCollectionId(
      activeTabId,
      selectedColId || collections[0]?.id || '',
      collections,
    );
    if (activeTabId.startsWith('r-new-') && !targetCol) {
      toast({
        title: 'Cannot Save',
        description: 'Create a collection in the sidebar first.',
        type: 'error',
      });
      return;
    }

    saveDraft(activeTabId, targetCol);
    toast({
      title: 'Changes Saved',
      description: `Saved request "${activeRequest.name}" successfully.`,
      type: 'success',
    });
  };

  const dismissCredentialReview = () => setPendingCredentialReview(null);

  const approvePendingCredentialReview = () => {
    if (!pendingCredentialReview) return;
    const { grantBinding } = useCredentialBindingStore.getState();
    for (const slot of pendingCredentialReview.missingSlots) {
      grantBinding({
        workspaceId: pendingCredentialReview.workspaceId,
        objectId: pendingCredentialReview.objectId,
        slot,
        approvedOrigin: pendingCredentialReview.approvedOrigin,
        approvedNetworkOrRpc: pendingCredentialReview.approvedNetworkOrRpc,
        source: 'user-approved',
      });
    }
    setPendingCredentialReview(null);
    toast({
      title: 'Credential Binding Approved',
      description: 'You can now send the request manually.',
      type: 'success',
    });
  };

  const executeGuardedRequest = async (mode: 'run' | 'simulate') => {
    if (!activeRequest) return;
    if (mode === 'simulate' && activeRequest.type !== 'WRITE') return;

    const { activeVariables, lockedSensitiveNames } =
      getExecutionEnvContext(activeRequest);
    if (lockedSensitiveNames.length > 0) {
      setUnlockDialogOpen(true);
      return;
    }

    const { isProtected, boundSlots, resolved, redacted } =
      resolveRequestForExecution(activeRequest, activeVariables);
    const workspaceId = useWorkspaceStore.getState().activeWorkspaceId;
    const customRpcUrl = useRpcStore
      .getState()
      .customRpcs.find((rpc) => rpc.id === resolved.customRpcId)?.url;
    const gate = verifyProtectedSendGate({
      workspaceId,
      request: activeRequest,
      resolvedRequest: resolved,
      isProtected,
      boundSlots,
      customRpcUrl,
    });

    if (!gate.allowed) {
      setPendingCredentialReview(gate.review);
      toast({
        title: 'Credential Review Required',
        description: gate.review.reason,
        type: 'error',
      });
      return;
    }

    setPendingCredentialReview(null);
    setIsLoading(true);
    updateActiveRequest({
      response: { status: 'Pending', data: null, duration: 0, logs: [] },
    });

    const start = Date.now();
    try {
      if (mode === 'simulate') {
        await simulateContractRequest(
          resolved,
          redacted,
          activeTabId,
          activeVariables,
          start,
        );
      } else if (isRestMethod(resolved.type)) {
        await runRestRequest(
          resolved,
          redacted,
          activeTabId,
          activeVariables,
          start,
          isProtected,
        );
      } else {
        await runContractRequest(
          resolved,
          redacted,
          activeTabId,
          activeVariables,
          start,
        );
      }
    } catch (err: unknown) {
      const duration = Date.now() - start;
      let errorMsg = getWalletErrorMessage(err);
      const originalErrorMsg =
        err instanceof Error && err.message ? err.message : errorMsg;
      if (
        mode === 'run' &&
        err instanceof Error &&
        err.message?.includes('Failed to fetch')
      ) {
        errorMsg =
          'Failed to fetch (CORS block or host unreachable). Ensure URL is correct.';
      }
      const redactedErrorMsg = redactSensitiveValues(errorMsg, activeVariables);
      const redactedLogErrorMsg = redactSensitiveValues(
        mode === 'run' && isRestMethod(resolved.type)
          ? originalErrorMsg
          : errorMsg,
        activeVariables,
      );
      const logPrefix = mode === 'simulate' ? '[Simulation] ' : '';

      addLog(activeTabId, `${logPrefix}Error occurred: ${redactedLogErrorMsg}`);
      updateActiveRequest({
        response: {
          status: 'Error',
          data: { error: redactedErrorMsg },
          duration,
          logs: [
            `[${new Date().toLocaleTimeString()}] ${mode === 'simulate' ? 'Simulation' : 'Execution'} failed: ${redactedLogErrorMsg}`,
          ],
        },
      });
      toast({
        title: mode === 'simulate' ? 'Simulation Failed' : 'Execution Failed',
        description: redactedErrorMsg,
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunRequest = () => executeGuardedRequest('run');
  const handleSimulateRequest = () => executeGuardedRequest('simulate');

  return {
    isLoading,
    selectedColId,
    unlockDialogOpen,
    pendingCredentialReview,
    setUnlockDialogOpen,
    setSelectedColId,
    dismissCredentialReview,
    approvePendingCredentialReview,
    handleTargetPaste,
    handleSaveActiveRequest,
    handleRunRequest,
    handleSimulateRequest,
  };
};
