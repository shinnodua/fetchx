import type React from 'react';
import {
  Button,
  Card,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../../components';
import type { ExternalMcpBridgeStatus } from '../../../../services/platform';
import {
  buildCodexConfigSnippet,
  buildGenericMcpHttpJsonSnippet,
  buildGenericMcpJsonSnippet,
} from './externalMcpSnippets';

export type CopySnippetTarget =
  | 'token'
  | 'codex'
  | 'url'
  | 'generic'
  | 'generic-http';

export interface ExternalMcpClientConfigCardProps {
  isDesktop: boolean;
  isEnabled: boolean;
  isTokenRevealed: boolean;
  endpointUrl: string;
  bridgeStatus: ExternalMcpBridgeStatus;
  copiedTarget: string | null;
  defaultClientTab: 'codex' | 'generic';
  onCopy: (target: CopySnippetTarget) => void;
}

const SNIPPET_BOX_CLASS =
  'max-w-full overflow-x-auto rounded-xl border border-foreground/10 bg-foreground/[0.03] p-3 font-mono text-xs leading-5 text-foreground';

export const ExternalMcpClientConfigCard: React.FC<
  ExternalMcpClientConfigCardProps
> = ({
  isDesktop,
  isEnabled,
  isTokenRevealed,
  endpointUrl,
  bridgeStatus,
  copiedTarget,
  defaultClientTab,
  onCopy,
}) => (
  <Card className="space-y-3 border-foreground/10 p-4">
    <h3 className="text-sm font-medium text-foreground">
      Client Configuration
    </h3>
    <Tabs defaultValue={defaultClientTab}>
      <TabsList className="mb-3">
        <TabsTrigger value="codex">Codex (~/.codex/config.toml)</TabsTrigger>
        <TabsTrigger value="generic">Generic MCP</TabsTrigger>
      </TabsList>
      <TabsContent value="codex" className="space-y-3">
        <p className="text-xs text-foreground/65">
          Add this block to ~/.codex/config.toml to connect Codex CLI to Fetchx
          Desktop.
        </p>
        <pre className={SNIPPET_BOX_CLASS}>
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
            onClick={() => onCopy('codex')}
          >
            {copiedTarget === 'codex' ? 'Copied!' : 'Copy config.toml'}
          </Button>
          <span className="text-xs text-foreground/55">
            Binding: 127.0.0.1:{bridgeStatus.port ?? '<port>'} (localhost only)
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
              onClick={() => onCopy('url')}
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
          <pre className={SNIPPET_BOX_CLASS}>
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
            onClick={() => onCopy('generic-http')}
          >
            {copiedTarget === 'generic-http' ? 'Copied!' : 'Copy HTTP MCP JSON'}
          </Button>
        </div>
        <div className="space-y-2 border-t border-foreground/10 pt-3">
          <p className="text-xs text-foreground/65">
            Stdio bridge config (auto-reads ~/.fetchx/mcp-bridge.json):
          </p>
          {!bridgeStatus.fetchxMcpCommandPath && (
            <p className="text-xs text-destructive">
              fetchx-mcp binary was not found on this machine. Use the HTTP MCP
              config above, or build/install fetchx-mcp first.
            </p>
          )}
          <pre className={SNIPPET_BOX_CLASS}>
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
            onClick={() => onCopy('generic')}
          >
            {copiedTarget === 'generic' ? 'Copied!' : 'Copy Stdio MCP JSON'}
          </Button>
        </div>
      </TabsContent>
    </Tabs>
  </Card>
);
