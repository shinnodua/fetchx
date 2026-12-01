import type React from 'react';
import { useEffect, useState } from 'react';
import {
  CheckIcon,
  CheckSolidIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
} from '../../../../assets/svgs';
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../../components';
import type { ExternalMcpBridgeStatus } from '../../../../services/platform';
import type { ExternalMcpActivity } from '../../hooks/useExternalMcpBridge';

export interface ExternalMcpBridgeTabProps {
  isDesktop: boolean;
  isDialogOpen: boolean;
  bridgeStatus: ExternalMcpBridgeStatus;
  bridgeError: string | null;
  isTogglingBridge: boolean;
  isRotatingToken: boolean;
  tokenRotatedNotice: boolean;
  onEnableBridge: () => void;
  onDisableBridge: () => void;
  onRotateToken: () => void;
  defaultClientTab?: 'codex' | 'generic';
}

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

export const ExternalMcpBridgeTab: React.FC<ExternalMcpBridgeTabProps> = ({
  isDesktop,
  isDialogOpen,
  bridgeStatus,
  bridgeError,
  isTogglingBridge,
  isRotatingToken,
  tokenRotatedNotice,
  onEnableBridge,
  onDisableBridge,
  onRotateToken,
  defaultClientTab = 'codex',
}) => {
  const [isTokenRevealed, setIsTokenRevealed] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  useEffect(() => {
    if (!isDialogOpen) setIsTokenRevealed(false);
  }, [isDialogOpen]);

  const copyValue = async (
    target: string,
    text: string,
    announcement: string,
  ) => {
    if (!navigator.clipboard?.writeText) return;
    await navigator.clipboard.writeText(text);
    setCopiedTarget(target);
    setLiveAnnouncement(announcement);
    setTimeout(
      () => setCopiedTarget((curr) => (curr === target ? null : curr)),
      2000,
    );
  };

  const isEnabled = bridgeStatus.enabled;
  const endpointUrl =
    bridgeStatus.endpointUrl ??
    (bridgeStatus.port
      ? `http://127.0.0.1:${bridgeStatus.port}/mcp`
      : 'http://127.0.0.1:<port>/mcp');
  const tokenInputValue = isTokenRevealed
    ? (bridgeStatus.token ?? '')
    : maskBearerToken(bridgeStatus.token);
  const snippetBoxClass =
    'max-w-full overflow-x-auto rounded-xl border border-foreground/10 bg-foreground/[0.03] p-3 font-mono text-xs leading-5 text-foreground';

  const handleCopy = (
    target: 'token' | 'codex' | 'url' | 'generic' | 'generic-http',
  ) => {
    const map: Record<typeof target, [string | null, string]> = {
      token: [bridgeStatus.token, 'Bearer token copied'],
      url: [endpointUrl, 'Endpoint URL copied'],
      codex: [
        buildCodexConfigSnippet({
          port: bridgeStatus.port,
          token: bridgeStatus.token,
          revealToken: true,
        }),
        'Codex config copied',
      ],
      'generic-http': [
        buildGenericMcpHttpJsonSnippet({
          endpointUrl,
          token: bridgeStatus.token,
          revealToken: true,
        }),
        'HTTP MCP JSON config copied',
      ],
      generic: [
        buildGenericMcpJsonSnippet({
          fetchxMcpCommandPath: bridgeStatus.fetchxMcpCommandPath,
        }),
        'Stdio MCP JSON config copied',
      ],
    };
    const [text, msg] = map[target];
    if (text) void copyValue(target, text, msg);
  };

  return (
    <div className="space-y-4">
      {!isDesktop && (
        <Alert
          title="Open Fetchx Desktop"
          icon={<InfoIcon title="Desktop app required" className="h-5 w-5" />}
        >
          External MCP Bridge listens on 127.0.0.1 and is only available in
          Fetchx Desktop.
        </Alert>
      )}

      <Card className="space-y-4 border-foreground/10 p-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium text-foreground">
                External MCP Bridge
              </h3>
              {isTogglingBridge ? (
                <Badge variant="primary">Starting…</Badge>
              ) : bridgeError && !isEnabled ? (
                <Badge
                  variant="ghost"
                  className="bg-destructive/15 text-destructive"
                >
                  Unavailable
                </Badge>
              ) : isEnabled && bridgeStatus.port ? (
                <Badge variant="secondary">
                  <CheckSolidIcon title="Active" className="mr-1 h-3.5 w-3.5" />
                  Active on 127.0.0.1:{bridgeStatus.port}
                </Badge>
              ) : (
                <Badge variant="ghost">Disabled</Badge>
              )}
            </div>
            <Switch
              checked={isEnabled}
              onCheckedChange={(checked) =>
                checked ? onEnableBridge() : onDisableBridge()
              }
              disabled={!isDesktop || isTogglingBridge}
              aria-label="Enable External MCP Bridge"
            />
          </div>
          <p className="text-xs leading-5 text-foreground/65">
            Allow local MCP clients on this machine to edit drafts &amp;
            collections in the active workspace.
          </p>
          {bridgeError && (
            <Alert
              variant="destructive"
              title="Bridge failed to start"
              icon={<InfoIcon title="Bridge error" className="h-5 w-5" />}
            >
              {bridgeError}
            </Alert>
          )}
        </div>

        {isDesktop && (
          <div className="space-y-2.5 border-t border-foreground/10 pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                Bearer Token
              </span>
              <span className="text-[11px] text-foreground/55">
                Required in Authorization header
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                density="sm"
                readOnly
                type={isTokenRevealed ? 'text' : 'password'}
                value={tokenInputValue}
                disabled={!isEnabled}
                aria-label="External MCP Bearer Token"
                className="min-w-0 flex-1 font-mono text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!isEnabled || !bridgeStatus.token}
                aria-pressed={isTokenRevealed}
                aria-label={
                  isTokenRevealed ? 'Hide Bearer token' : 'Reveal Bearer token'
                }
                onClick={() => setIsTokenRevealed((v) => !v)}
              >
                {isTokenRevealed ? (
                  <EyeOffIcon title="Hide token" className="mr-1 h-3.5 w-3.5" />
                ) : (
                  <EyeIcon title="Reveal token" className="mr-1 h-3.5 w-3.5" />
                )}
                {isTokenRevealed ? 'Hide' : 'Reveal'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isEnabled || !bridgeStatus.token}
                onClick={() =>
                  bridgeStatus.token &&
                  void copyValue(
                    'token',
                    bridgeStatus.token,
                    'Bearer token copied',
                  )
                }
              >
                {copiedTarget === 'token' ? (
                  <CheckIcon title="Copied" className="mr-1 h-3.5 w-3.5" />
                ) : (
                  <CopyIcon title="Copy token" className="mr-1 h-3.5 w-3.5" />
                )}
                {copiedTarget === 'token' ? 'Copied' : 'Copy'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isEnabled || isRotatingToken}
                isLoading={isRotatingToken}
                onClick={onRotateToken}
              >
                Rotate Token
              </Button>
            </div>
            {tokenRotatedNotice && (
              <Alert
                variant="warning"
                title="Token rotated"
                icon={<InfoIcon title="Token rotated" className="h-5 w-5" />}
              >
                Token rotated. Update any connected external MCP clients with
                the new token.
              </Alert>
            )}
          </div>
        )}
      </Card>

      <Card className="space-y-3 border-foreground/10 p-4">
        <h3 className="text-sm font-medium text-foreground">
          Client Configuration
        </h3>
        <Tabs defaultValue={defaultClientTab}>
          <TabsList className="mb-3">
            <TabsTrigger value="codex">
              Codex (~/.codex/config.toml)
            </TabsTrigger>
            <TabsTrigger value="generic">Generic MCP</TabsTrigger>
          </TabsList>
          <TabsContent value="codex" className="space-y-3">
            <p className="text-xs text-foreground/65">
              Add this block to ~/.codex/config.toml to connect Codex CLI to
              Fetchx Desktop.
            </p>
            <pre className={snippetBoxClass}>
              {buildCodexConfigSnippet({
                port: bridgeStatus.port,
                token: bridgeStatus.token,
                revealToken: isTokenRevealed,
              })}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!isDesktop || !isEnabled}
                onClick={() => handleCopy('codex')}
              >
                {copiedTarget === 'codex' ? 'Copied!' : 'Copy config.toml'}
              </Button>
              <span className="text-xs text-foreground/55">
                Binding: 127.0.0.1:{bridgeStatus.port ?? '<port>'} (localhost
                only)
              </span>
            </div>
          </TabsContent>
          <TabsContent value="generic" className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    density="sm"
                    readOnly
                    value={endpointUrl}
                    aria-label="MCP HTTP endpoint URL"
                    className="font-mono text-xs"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!isDesktop || !isEnabled}
                  onClick={() => handleCopy('url')}
                  className="shrink-0"
                >
                  {copiedTarget === 'url' ? 'Copied' : 'Copy URL'}
                </Button>
              </div>
              <p className="text-xs text-foreground/55">
                Send header Authorization: Bearer &lt;token&gt;
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-xs text-foreground/65">
                HTTP MCP config (for clients using serverUrl and headers):
              </p>
              <pre className={snippetBoxClass}>
                {buildGenericMcpHttpJsonSnippet({
                  endpointUrl,
                  token: bridgeStatus.token,
                  revealToken: isTokenRevealed,
                })}
              </pre>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!isDesktop || !isEnabled}
                onClick={() => handleCopy('generic-http')}
              >
                {copiedTarget === 'generic-http'
                  ? 'Copied!'
                  : 'Copy HTTP MCP JSON'}
              </Button>
            </div>
            <div className="space-y-2 border-t border-foreground/10 pt-3">
              <p className="text-xs text-foreground/65">
                Stdio bridge config (auto-reads ~/.fetchx/mcp-bridge.json):
              </p>
              {!bridgeStatus.fetchxMcpCommandPath && (
                <p className="text-xs text-destructive">
                  fetchx-mcp binary was not found on this machine. Use the HTTP
                  MCP config above, or build/install fetchx-mcp first.
                </p>
              )}
              <pre className={snippetBoxClass}>
                {buildGenericMcpJsonSnippet({
                  fetchxMcpCommandPath: bridgeStatus.fetchxMcpCommandPath,
                })}
              </pre>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  !isDesktop || !isEnabled || !bridgeStatus.fetchxMcpCommandPath
                }
                onClick={() => handleCopy('generic')}
              >
                {copiedTarget === 'generic' ? 'Copied!' : 'Copy Stdio MCP JSON'}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </Card>

      <Alert
        title="Scoped workspace permissions (P0_TOOLS only)"
        icon={<InfoIcon title="Permission scope" className="h-5 w-5" />}
      >
        <p className="text-xs leading-5">
          <strong>Allowed:</strong> P0_TOOLS in the active workspace
          (create/update REST &amp; Web3 drafts, collections, search, and
          allowed UI navigation). <strong>Blocked:</strong> Environments,
          secrets, sending HTTP/RPC requests, wallet signing, export, and
          shell/filesystem execution.
        </p>
      </Alert>

      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>
    </div>
  );
};

export interface ExternalMcpActivityCardProps {
  activity: ExternalMcpActivity;
  canOpenObject: boolean;
  canUndo: boolean;
  onOpenObject: (objectId: string) => void;
  onUndo: () => void;
  onDismiss: () => void;
}

export const ExternalMcpActivityCard: React.FC<
  ExternalMcpActivityCardProps
> = ({ activity, canOpenObject, canUndo, onOpenObject, onUndo, onDismiss }) => (
  <Card className="space-y-2 border-primary-200/70 bg-background/85 p-3 text-xs dark:border-primary-800/60">
    <div className="flex items-center justify-between gap-2">
      <Badge variant="secondary">External MCP</Badge>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onDismiss}
        className="h-6 px-2 text-xs"
      >
        Dismiss
      </Button>
    </div>
    <p className="font-medium text-foreground">
      {activity.toolName} • {activity.safeMessage}
    </p>
    {activity.mutationCount > 0 && (
      <p className="text-foreground/60">
        {activity.mutationCount} workspace{' '}
        {activity.mutationCount === 1 ? 'change' : 'changes'}
      </p>
    )}
    <div className="flex flex-wrap gap-2">
      {canOpenObject && activity.objectId && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => activity.objectId && onOpenObject(activity.objectId)}
        >
          Open
        </Button>
      )}
      {activity.mutationCount > 0 && canUndo && (
        <Button type="button" variant="outline" size="sm" onClick={onUndo}>
          Undo external change
        </Button>
      )}
    </div>
  </Card>
);
