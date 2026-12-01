import { beforeEach, describe, expect, test } from 'bun:test';
import { useCredentialBindingStore } from '../../../../store/security/useCredentialBindingStore';
import type { RequestItem } from '../../types';
import { verifyProtectedSendGate } from '../useRunRestRequest';

describe('verifyProtectedSendGate', () => {
  beforeEach(() => {
    useCredentialBindingStore.getState().resetLedger();
  });

  const baseRestRequest: RequestItem = {
    id: 'req-rest-1',
    name: 'Protected REST',
    type: 'GET',
    target: 'https://api.example.com/v1/me',
    headers: [{ key: 'Authorization', value: 'Bearer {{API_KEY}}' }],
  };

  test('allows unprotected requests without credential bindings', () => {
    const res = verifyProtectedSendGate({
      workspaceId: 'ws-1',
      request: baseRestRequest,
      resolvedRequest: baseRestRequest,
      isProtected: false,
      boundSlots: [],
    });
    expect(res).toEqual({ allowed: true });
  });

  test('fails closed and exposes PendingCredentialReview when binding is missing', () => {
    const res = verifyProtectedSendGate({
      workspaceId: 'ws-1',
      request: baseRestRequest,
      resolvedRequest: {
        ...baseRestRequest,
        headers: [{ key: 'Authorization', value: 'Bearer secret-123' }],
      },
      isProtected: true,
      boundSlots: ['header:authorization'],
    });

    expect(res.allowed).toBe(false);
    if (!res.allowed) {
      expect(res.review.objectId).toBe('req-rest-1');
      expect(res.review.approvedOrigin).toBe('https://api.example.com');
      expect(res.review.missingSlots).toEqual(['header:authorization']);
    }
  });

  test('fails closed when binding exists for a different origin', () => {
    useCredentialBindingStore.getState().grantBinding({
      workspaceId: 'ws-1',
      objectId: 'req-rest-1',
      slot: 'header:authorization',
      approvedOrigin: 'https://api.example.com',
      approvedNetworkOrRpc: '',
    });

    const redirected = verifyProtectedSendGate({
      workspaceId: 'ws-1',
      request: baseRestRequest,
      resolvedRequest: {
        ...baseRestRequest,
        target: 'https://evil.example.com/steal',
      },
      isProtected: true,
      boundSlots: ['header:authorization'],
    });

    expect(redirected.allowed).toBe(false);
    if (!redirected.allowed) {
      expect(redirected.review.approvedOrigin).toBe('https://evil.example.com');
      expect(redirected.review.missingSlots).toEqual(['header:authorization']);
    }
  });

  test('allows protected REST send when exact origin and slot binding exist', () => {
    useCredentialBindingStore.getState().grantBinding({
      workspaceId: 'ws-1',
      objectId: 'req-rest-1',
      slot: 'header:authorization',
      approvedOrigin: 'https://api.example.com',
      approvedNetworkOrRpc: '',
    });

    const res = verifyProtectedSendGate({
      workspaceId: 'ws-1',
      request: baseRestRequest,
      resolvedRequest: baseRestRequest,
      isProtected: true,
      boundSlots: ['header:authorization'],
    });

    expect(res).toEqual({ allowed: true });
  });
});
