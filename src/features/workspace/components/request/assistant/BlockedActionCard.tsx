import type React from 'react';
import { CloseIcon } from '../../../../../assets/svgs';
import { Badge, Button, Card, CardContent } from '../../../../../components';
import {
  type BlockedAction,
  type BlockedReasonClass,
  MAX_BLOCKED_ACTION_SHORTCUTS,
  type UserShortcut,
  type UserShortcutDestination,
  validateUserShortcutDispatch,
} from '../../../utils/assistant/decisions';

export interface BlockedActionCardProps {
  action: BlockedAction;
  currentWorkspaceId: string;
  knownObjectIds: ReadonlySet<string>;
  isStale?: boolean;
  onShortcutClick: (
    shortcut: UserShortcut,
    triggerElement: HTMLButtonElement | null,
  ) => void;
  onDismiss?: () => void;
}

interface ReasonCopy {
  headerLabel: string;
  safetyReason: string;
  guidance: string;
}

const REASON_COPY: Record<BlockedReasonClass, ReasonCopy> = {
  'capability-denied': {
    headerLabel: 'Protected action — manual step required',
    safetyReason:
      'This action is outside the workspace capabilities granted to the assistant.',
    guidance:
      'Review the workspace scope or perform this step directly using Fetchx controls.',
  },
  'execution-prohibited': {
    headerLabel: 'Execution blocked — user action required',
    safetyReason:
      'Assistant cannot send HTTP requests, call RPC methods, or sign transactions.',
    guidance:
      'Open the request draft, review all fields, and click Send or Execute yourself.',
  },
  'environment-prohibited': {
    headerLabel: 'Protected action — manual step required',
    safetyReason:
      'Assistant cannot create, view, or modify environments or secrets.',
    guidance:
      'Open Manage Environments, select or create an environment, and enter the value directly. Enable Sensitive for secrets.',
  },
  'credential-policy': {
    headerLabel: 'Credential review required',
    safetyReason:
      'Credentials cannot be attached or sent to an unverified destination without your explicit approval.',
    guidance:
      'Review the destination and credential slot before allowing access.',
  },
  'budget-exceeded': {
    headerLabel: 'Assistant budget reached',
    safetyReason:
      'Turn or workspace mutation limits were reached to protect your workspace.',
    guidance:
      'Review completed steps or narrow your request before starting a new turn.',
  },
  'session-terminal': {
    headerLabel: 'Session ended',
    safetyReason:
      'This assistant session was stopped, revoked, expired, or disconnected.',
    guidance:
      'Start a new prompt in the active workspace if you want to continue.',
  },
  'stale-revision': {
    headerLabel: 'Workspace changed — action skipped',
    safetyReason:
      'The target item was modified after the assistant planned this step.',
    guidance:
      'Open the request to inspect its current state before making further edits.',
  },
  'validation-failed': {
    headerLabel: 'Invalid request payload',
    safetyReason:
      'The assistant output did not pass local schema or safety validation.',
    guidance:
      'Review the active draft manually or rephrase your prompt with specific fields.',
  },
  'runtime-unqualified': {
    headerLabel: 'Agent unavailable for assistant tasks',
    safetyReason:
      'The selected runtime does not meet desktop isolation requirements.',
    guidance: 'Open Manage Agents and connect a verified isolated runtime.',
  },
};

const SHORTCUT_LABELS: Record<UserShortcutDestination, string> = {
  'environment-manager': 'Open Environments',
  'rpc-manager': 'Open RPCs',
  'agent-manager': 'Manage Agents',
  'workspace-manager': 'Open Workspace Settings',
  'request-review': 'Open Request',
  'response-view': 'View Response',
  'logs-view': 'View Console Logs',
  'credential-review': 'Review Credential Change',
};

export const BlockedActionCard: React.FC<BlockedActionCardProps> = ({
  action,
  currentWorkspaceId,
  knownObjectIds,
  isStale = false,
  onShortcutClick,
  onDismiss,
}) => {
  const copy = REASON_COPY[action.reasonClass];
  const shortcuts = action.shortcuts.slice(0, MAX_BLOCKED_ACTION_SHORTCUTS);

  const hasUnavailableShortcut =
    isStale ||
    shortcuts.some(
      (shortcut) =>
        !validateUserShortcutDispatch(shortcut, {
          isUserGesture: true,
          currentWorkspaceId,
          knownObjectIds,
        }).allowed,
    );

  return (
    <Card
      className="border border-foreground/15 border-l-4 border-l-primary-500 bg-background/90"
      data-testid="assistant-blocked-action-card"
    >
      <CardContent className="space-y-2.5 p-3 pt-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="primary">Not performed</Badge>
            <span className="font-medium text-foreground/85">
              {copy.headerLabel}
            </span>
          </div>
          {onDismiss && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onDismiss}
              aria-label="Dismiss blocked action notice"
              className="shrink-0"
            >
              <CloseIcon title="Dismiss" className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="space-y-1">
          <p className="font-semibold text-foreground break-words">
            {action.notPerformedStep}
          </p>
          <p className="text-foreground/75 break-words">{copy.safetyReason}</p>
          <p className="text-[11px] text-foreground/65 break-words">
            {copy.guidance}
          </p>
        </div>

        {shortcuts.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <div className="flex flex-wrap gap-2">
              {shortcuts.map((shortcut) => {
                const validation = validateUserShortcutDispatch(shortcut, {
                  isUserGesture: true,
                  currentWorkspaceId,
                  knownObjectIds,
                });
                const disabled = isStale || !validation.allowed;
                const label = SHORTCUT_LABELS[shortcut.destination];

                return (
                  <Button
                    key={`${shortcut.destination}:${shortcut.targetObjectId ?? 'global'}`}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={(event) => {
                      if (disabled) return;
                      onShortcutClick(shortcut, event.currentTarget);
                    }}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            {hasUnavailableShortcut && (
              <p className="text-[11px] text-foreground/55">
                Shortcut unavailable — target is not in the current workspace or
                no longer exists.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
