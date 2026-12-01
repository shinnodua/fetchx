import { describe, expect, test } from 'bun:test';

import { resolveRequestForExecution } from '../resolvedRequest';

describe('resolveRequestForExecution', () => {
  test('resolves request fields while retaining a redacted execution record', () => {
    const result = resolveRequestForExecution(
      {
        id: 'request-1',
        name: 'Users',
        type: 'GET',
        target: 'https://example.com/{{TOKEN}}',
        headers: [{ key: 'Authorization', value: 'Bearer {{TOKEN}}' }],
        args: { token: '{{TOKEN}}' },
      },
      [
        {
          id: 'token',
          key: 'TOKEN',
          value: 'secret',
          enabled: true,
          sensitive: true,
        },
      ],
    );

    expect(result.isProtected).toBe(true);
    expect(result.boundSlots).toEqual([
      'target',
      'header:authorization',
      'arg:token',
    ]);
    expect(result.resolved.target).toBe('https://example.com/secret');
    expect(result.resolved.headers).toEqual([
      { key: 'Authorization', value: 'Bearer secret' },
    ]);
    expect(result.redacted.target).not.toContain('secret');
    expect(result.redacted.headers?.[0]?.value).not.toContain('secret');
  });

  test('detects protected slots across queryParams, body, formData, and unresolved/locked placeholders', () => {
    const result = resolveRequestForExecution(
      {
        id: 'request-2',
        name: 'Protected Slots',
        type: 'POST',
        target: 'https://api.example.com/upload',
        queryParams: [{ key: 'api_key', value: '{{LOCKED_KEY}}' }],
        body: '{"token":"{{MISSING_VAR}}"}',
        formData: [{ key: 'secretField', value: '{{PUBLIC_VAR}}' }],
      },
      [
        {
          id: 'locked',
          key: 'LOCKED_KEY',
          value: '',
          enabled: true,
          sensitive: true,
        },
        {
          id: 'pub',
          key: 'PUBLIC_VAR',
          value: 'hello',
          enabled: true,
          sensitive: false,
        },
      ],
    );

    expect(result.isProtected).toBe(true);
    expect(result.boundSlots).toEqual(['body', 'query:api_key']);
    expect(result.resolved.formData).toEqual([
      { key: 'secretField', value: 'hello' },
    ]);
  });

  test('reports isProtected false when only non-sensitive enabled variables are used', () => {
    const result = resolveRequestForExecution(
      {
        id: 'request-3',
        name: 'Public',
        type: 'GET',
        target: 'https://api.example.com/{{VERSION}}/items',
      },
      [
        {
          id: 'ver',
          key: 'VERSION',
          value: 'v2',
          enabled: true,
          sensitive: false,
        },
      ],
    );

    expect(result.isProtected).toBe(false);
    expect(result.boundSlots).toEqual([]);
    expect(result.resolved.target).toBe('https://api.example.com/v2/items');
  });
});
