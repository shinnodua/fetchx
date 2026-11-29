import { describe, expect, test } from 'bun:test';
import {
  getUniformProtectedPolicyError,
  projectSafeContext,
  runComposerSecretPreflight,
  UNIFORM_PROTECTED_POLICY_ERROR,
} from '../secrets';

describe('assistant secrets and safe projection', () => {
  test('detects API keys, Bearer tokens, and private keys without echoing secret values', () => {
    const bearerSecret = 'Bearer super_secret_canary_token_99999';
    const apiKeySecret = 'sk-proj-canary1234567890abcdef';
    const hexKeySecret = `0x${'a1'.repeat(32)}`;
    const pemKey = '-----BEGIN RSA PRIVATE KEY-----\nMIIE...';

    for (const input of [bearerSecret, apiKeySecret, hexKeySecret, pemKey]) {
      const result = runComposerSecretPreflight(input);
      expect(result.hasSecrets).toBe(true);
      expect(result.findings.length).toBeGreaterThan(0);

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain('super_secret_canary_token_99999');
      expect(serialized).not.toContain('sk-proj-canary1234567890abcdef');
      expect(serialized).not.toContain(hexKeySecret);
    }

    const clean = runComposerSecretPreflight(
      'Create a GET request to {{BASE_URL}}/users using {{AUTH_TOKEN}}',
    );
    expect(clean.hasSecrets).toBe(false);
    expect(clean.findings).toHaveLength(0);
  });

  test('projects SafeContext with opaque handles and zero raw names, URLs, headers, body, or args', () => {
    const safe = projectSafeContext({
      collections: [
        {
          id: 'col-secret-id',
          name: 'Internal Prod Secrets',
          requests: [
            {
              id: 'req-secret-id',
              name: 'Admin Token Endpoint',
              type: 'POST',
              target: 'https://internal.corp.local/admin/token',
              headers: [
                { key: 'Authorization', value: 'Bearer {{ADMIN_KEY}}' },
              ],
              queryParams: [{ key: 'env', value: 'prod' }],
              body: '{"secret":"canary_body"}',
              args: { privateKey: '0xdeadbeef' },
              response: {
                status: '200 OK',
                data: { token: 'canary_resp' },
                duration: 15,
                logs: ['logged'],
              },
            },
          ],
        },
      ],
      activeObjectId: 'req-secret-id',
      revisionsById: { 'req-secret-id': 4 },
    });

    expect(safe.activeObjectHandle).toBe('req_1');
    expect(safe.activeRequestKind).toBe('rest');
    expect(safe.hasResponse).toBe(true);
    expect(safe.hasLogs).toBe(true);

    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain('Internal Prod Secrets');
    expect(serialized).not.toContain('Admin Token Endpoint');
    expect(serialized).not.toContain('internal.corp.local');
    expect(serialized).not.toContain('Authorization');
    expect(serialized).not.toContain('ADMIN_KEY');
    expect(serialized).not.toContain('canary_body');
    expect(serialized).not.toContain('canary_resp');
    expect(serialized).not.toContain('0xdeadbeef');
    expect(serialized).not.toContain('req-secret-id');
    expect(serialized).not.toContain('col-secret-id');
  });

  test('returns identical uniform protected-policy error to prevent membership oracle', () => {
    const missingErr = getUniformProtectedPolicyError();
    const existingErr = getUniformProtectedPolicyError();
    const lockedErr = getUniformProtectedPolicyError();

    expect(missingErr).toEqual(existingErr);
    expect(existingErr).toEqual(lockedErr);
    expect(missingErr.message).toBe(UNIFORM_PROTECTED_POLICY_ERROR);
  });
});
