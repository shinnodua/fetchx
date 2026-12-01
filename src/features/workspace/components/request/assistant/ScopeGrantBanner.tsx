import type React from 'react';
import { CheckSolidIcon, InfoIcon } from '../../../../../assets/svgs';
import { Badge, Button, Card, CardContent } from '../../../../../components';

export interface ScopeGrantBannerProps {
  workspaceName: string;
  isGranted: boolean;
  isVerifiedIsolated: boolean;
  compatibilityLabel: string;
  destinationLabel: string;
  onGrant: () => void;
  onRevoke: () => void;
  onCancel?: () => void;
}

const GRANTED_CAPABILITIES: readonly string[] = [
  'Create and edit request drafts (REST & Web3)',
  'Create collections and save drafts',
  'Search local requests and open allowed UI sections',
];

const EXCLUDED_CAPABILITIES: readonly string[] = [
  'No access to Environments or Secrets',
  'No sending HTTP requests, RPC calls, or signing',
  'No export, GitHub sync, or filesystem/shell access',
];

export const ScopeGrantBanner: React.FC<ScopeGrantBannerProps> = ({
  workspaceName,
  isGranted,
  isVerifiedIsolated,
  compatibilityLabel,
  destinationLabel,
  onGrant,
  onRevoke,
  onCancel,
}) => {
  if (isGranted) {
    return (
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary-200/70 bg-background/80 px-3 py-2 text-xs dark:border-primary-800/60"
        data-testid="assistant-scope-strip"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-medium text-foreground">
              Scope: {workspaceName}
            </span>
            <span className="text-foreground/60">
              • Drafts, Collections, Nav
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={isVerifiedIsolated ? 'secondary' : 'ghost'}
              className="gap-1"
            >
              {isVerifiedIsolated && (
                <CheckSolidIcon title="Verified" className="h-3 w-3 shrink-0" />
              )}
              {compatibilityLabel}
            </Badge>
            <span className="truncate text-[11px] text-foreground/65">
              {destinationLabel}
            </span>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRevoke}
          className="shrink-0 text-destructive hover:bg-destructive/10"
        >
          Revoke
        </Button>
      </div>
    );
  }

  return (
    <Card
      className="border-primary-200/80 bg-background/95 dark:border-primary-800/70"
      data-testid="assistant-scope-grant-gate"
    >
      <CardContent className="space-y-3 p-3.5 pt-3.5 text-xs">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              Allow assistant in &ldquo;{workspaceName}&rdquo;
            </h3>
            <Badge variant={isVerifiedIsolated ? 'secondary' : 'ghost'}>
              {compatibilityLabel}
            </Badge>
          </div>
          <p className="text-[11px] text-foreground/65">{destinationLabel}</p>
        </div>

        <div className="space-y-1.5">
          <p className="font-medium text-foreground">Granted capabilities</p>
          <ul className="space-y-1 text-foreground/80">
            {GRANTED_CAPABILITIES.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <CheckSolidIcon
                  title="Allowed"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary-600 dark:text-secondary-400"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-1.5 rounded-lg border border-foreground/10 bg-foreground/5 p-2.5">
          <p className="font-medium text-foreground/85">
            Explicitly excluded (protected)
          </p>
          <ul className="space-y-1 text-foreground/70">
            {EXCLUDED_CAPABILITIES.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <InfoIcon
                  title="Excluded"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground/55"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="button" variant="primary" size="sm" onClick={onGrant}>
            Grant workspace scope
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
