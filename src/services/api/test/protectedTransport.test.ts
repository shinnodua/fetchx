import { describe, expect, test } from 'bun:test';
import { apiRequest } from '../httpClient';
import { executeNativeRequest } from '../nativeClient';
import { callCorsProxy } from '../proxyClient';
import { executeRestApiCall } from '../restApi';

describe('protected send redirect and proxy matrix', () => {
  test('disables CORS proxy fallback on protectedSend even if proxy flags are passed', async () => {
    await expect(
      apiRequest(
        {
          url: 'https://api.example.com/protected',
          method: 'GET',
          headers: { Authorization: 'Bearer secret' },
        },
        {
          protectedSend: true,
          proxyOnBrowserBlock: true,
          proxyOnForbiddenResponse: true,
          executeDirectRequest: async () => {
            throw new TypeError('Failed to fetch (CORS)');
          },
        },
      ),
    ).rejects.toThrow('Failed to fetch (CORS)');

    const direct403 = await apiRequest(
      {
        url: 'https://api.example.com/protected',
        method: 'GET',
      },
      {
        protectedSend: true,
        proxyOnForbiddenResponse: true,
        executeDirectRequest: async () => ({
          status: 403,
          statusText: 'Forbidden',
          headers: {},
          data: 'denied',
          proxied: false,
        }),
      },
    );
    expect(direct403.status).toBe(403);
    expect(direct403.proxied).toBe(false);
  });

  test('passes redirect: error on browser direct fetch for protectedSend', async () => {
    const originalFetch = globalThis.fetch;
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      capturedInit = init;
      return new Response('ok', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }) as typeof fetch;

    try {
      await executeRestApiCall(
        'GET',
        'https://api.example.com/secret',
        [{ key: 'Authorization', value: 'Bearer token' }],
        undefined,
        undefined,
        undefined,
        undefined,
        { protectedSend: true },
      );

      expect(capturedInit?.redirect).toBe('error');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('passes allowRedirects: false to native HTTP executor on protectedSend', async () => {
    let capturedAllowRedirects: boolean | undefined;

    const response = await executeNativeRequest(
      {
        url: 'https://api.example.com/native',
        method: 'GET',
        headers: { Authorization: 'Bearer token' },
        protectedSend: true,
      },
      async (payload) => {
        capturedAllowRedirects = payload.allowRedirects;
        return {
          status: 302,
          statusText: 'Found',
          headers: { location: 'https://evil.example.com/steal' },
          body: '',
        };
      },
    );

    expect(capturedAllowRedirects).toBe(false);
    expect(response.status).toBe(302);
  });

  test('fails closed if callCorsProxy is invoked directly with protectedSend', async () => {
    await expect(
      callCorsProxy(
        {
          url: 'https://api.example.com/secret',
          method: 'GET',
        },
        { protectedSend: true },
      ),
    ).rejects.toThrow(
      'CORS proxy fallback is disabled for protected requests.',
    );
  });
});
