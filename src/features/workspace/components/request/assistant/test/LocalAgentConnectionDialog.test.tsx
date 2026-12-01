import { describe, expect, test } from 'bun:test';
import { getLocalAgentQualificationView } from '../../LocalAgentConnectionDialog';

describe('LocalAgentConnectionDialog qualification', () => {
  test('marks CLI agents without verified isolation as unisolated requiring explicit opt-in by default', () => {
    const view = getLocalAgentQualificationView({
      id: 'cli:claude',
      name: 'Claude CLI',
      kind: 'cli',
      command: 'claude',
      protocol: 'cli',
    });

    expect(view.qualified).toBe(false);
    expect(view.requiresOptIn).toBe(true);
    expect(view.isolationLabel).toBe('Unisolated CLI');
    expect(view.destinationLabel).toBe(
      'Runs on host machine (filesystem, shell, network)',
    );
    expect(view.unavailableReason).toContain('opt-in');
  });

  test('defaults HTTP agents without qualified: true to Unverified and never labels localhost as offline-only', () => {
    const unverified = getLocalAgentQualificationView({
      id: 'http-ollama',
      name: 'Ollama',
      kind: 'http',
      endpoint: 'http://127.0.0.1:11434',
      protocol: 'ollama',
    });

    expect(unverified.qualified).toBe(false);
    expect(unverified.isolationLabel).toBe('Unverified');
    expect(unverified.destinationLabel).toContain(
      'cannot confirm offline-only',
    );

    const qualified = getLocalAgentQualificationView({
      id: 'http-ollama',
      name: 'Ollama',
      kind: 'http',
      endpoint: 'http://127.0.0.1:11434',
      protocol: 'ollama',
      qualified: true,
    });

    expect(qualified.qualified).toBe(true);
    expect(qualified.isolationLabel).toBe(
      'Local HTTP inference — model process runs externally; Fetchx enforces tool/data isolation at the app boundary',
    );
    expect(qualified.destinationLabel).toContain('cannot confirm offline-only');
  });

  test('respects explicit qualification overrides by agent id', () => {
    const view = getLocalAgentQualificationView(
      {
        id: 'cli-codex',
        name: 'Codex CLI',
        kind: 'cli',
        command: 'codex',
        protocol: 'cli',
      },
      {
        'cli-codex': {
          qualified: true,
          isolationLabel: 'Verified isolated (sandboxed MCP)',
          destinationLabel: 'Processing: OpenAI (external cloud)',
        },
      },
    );

    expect(view.qualified).toBe(true);
    expect(view.isolationLabel).toBe('Verified isolated (sandboxed MCP)');
    expect(view.destinationLabel).toBe('Processing: OpenAI (external cloud)');
  });
});
