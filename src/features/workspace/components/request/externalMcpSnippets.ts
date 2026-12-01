export function maskBearerToken(token: string | null): string {
  if (!token) return '••••••••••••';
  const tail = token.length > 4 ? token.slice(-4) : token;
  return `••••••••••••${tail}`;
}

export function buildCodexConfigSnippet(params: {
  port: number | null;
  token: string | null;
  revealToken: boolean;
}): string {
  const portLabel = params.port ?? '<port>';
  const tokenValue = params.revealToken
    ? (params.token ?? '<token>')
    : maskBearerToken(params.token);
  return `[mcp_servers.fetchx]\nurl = "http://127.0.0.1:${portLabel}/mcp"\nbearer_token_env_var = "FETCHX_MCP_TOKEN"\n# Or inline HTTP header if not using an env var:\n# http_headers = { Authorization = "Bearer ${tokenValue}" }`;
}

export function buildGenericMcpJsonSnippet(params: {
  fetchxMcpCommandPath: string | null;
}): string {
  const commandPath = params.fetchxMcpCommandPath || 'fetchx-mcp';
  return JSON.stringify(
    { mcpServers: { fetchx: { command: commandPath } } },
    null,
    2,
  );
}

export function buildGenericMcpHttpJsonSnippet(params: {
  endpointUrl: string;
  token: string | null;
  revealToken: boolean;
}): string {
  const tokenValue = params.revealToken
    ? (params.token ?? '<token>')
    : maskBearerToken(params.token);
  return JSON.stringify(
    {
      mcpServers: {
        fetchx: {
          serverUrl: params.endpointUrl,
          headers: {
            Authorization: `Bearer ${tokenValue}`,
            'Content-Type': 'application/json',
          },
        },
      },
    },
    null,
    2,
  );
}
