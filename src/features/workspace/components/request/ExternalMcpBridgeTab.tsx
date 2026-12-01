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
} from '../../../../components';
import type { ExternalMcpBridgeStatus } from '../../../../services/platform';
import {
  type CopySnippetTarget,
  ExternalMcpClientConfigCard,
} from './ExternalMcpClientConfigCard';
import {
  buildCodexConfigSnippet,
  buildGenericMcpHttpJsonSnippet,
  buildGenericMcpJsonSnippet,
  maskBearerToken,
} from './externalMcpSnippets';

export {
  ExternalMcpActivityCard,
  type ExternalMcpActivityCardProps,
} from './ExternalMcpActivityCard';
export {
  buildCodexConfigSnippet,
  buildGenericMcpHttpJsonSnippet,
  buildGenericMcpJsonSnippet,
  maskBearerToken,
};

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

  const handleCopy = (target: CopySnippetTarget) => {
    const map: Record<CopySnippetTarget, [string | null, string]> = {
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
                onClick={() => handleCopy('token')}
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

      <ExternalMcpClientConfigCard
        isDesktop={isDesktop}
        isEnabled={isEnabled}
        isTokenRevealed={isTokenRevealed}
        endpointUrl={endpointUrl}
        bridgeStatus={bridgeStatus}
        copiedTarget={copiedTarget}
        defaultClientTab={defaultClientTab}
        onCopy={handleCopy}
      />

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
