import { useReducedMotion } from 'framer-motion';
import type React from 'react';
import {
  CheckSolidIcon,
  InfoIcon,
  SpinnerIcon,
  XIcon,
} from '../../../../../assets/svgs';
import { Badge, Button, Card, CardContent } from '../../../../../components';

export type TaskProgressStatus =
  | 'running'
  | 'waiting-for-user'
  | 'stopped'
  | 'partial-success'
  | 'completed'
  | 'blocked'
  | 'quota-reached'
  | 'timed-out'
  | 'disconnected';

export type StepItemStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'blocked'
  | 'skipped';

export interface AssistantStepItem {
  id: string;
  label: string;
  status: StepItemStatus;
  maskedTarget?: string;
  note?: string;
}

export interface StepProgressCardProps {
  title: string;
  status: TaskProgressStatus;
  steps: readonly AssistantStepItem[];
  isStopping?: boolean;
  onStop?: () => void;
  emptyNotice?: string;
}

interface StatusConfig {
  label: string;
  badgeVariant: 'primary' | 'secondary' | 'outline' | 'ghost';
  badgeClassName?: string;
  milestoneText: string;
  notice?: string;
}

const STATUS_CONFIG: Record<TaskProgressStatus, StatusConfig> = {
  running: {
    label: 'Running',
    badgeVariant: 'secondary',
    milestoneText: 'Assistant running',
  },
  'waiting-for-user': {
    label: 'Waiting for you',
    badgeVariant: 'primary',
    milestoneText: 'Action waiting for your decision',
  },
  stopped: {
    label: 'Stopped',
    badgeVariant: 'ghost',
    milestoneText: 'Assistant stopped',
  },
  'partial-success': {
    label: 'Partial success',
    badgeVariant: 'primary',
    milestoneText: 'Task partially completed',
  },
  completed: {
    label: 'Completed',
    badgeVariant: 'secondary',
    milestoneText: 'Task completed',
  },
  blocked: {
    label: 'Blocked',
    badgeVariant: 'ghost',
    badgeClassName: 'bg-destructive/15 text-destructive',
    milestoneText: 'Task blocked by policy',
  },
  'quota-reached': {
    label: 'Quota reached',
    badgeVariant: 'ghost',
    badgeClassName: 'bg-destructive/15 text-destructive',
    milestoneText: 'Task quota reached',
    notice:
      'Turn or workspace limit reached (12 calls / 10 changes per turn). Completed steps are preserved below.',
  },
  'timed-out': {
    label: 'Timed out',
    badgeVariant: 'ghost',
    badgeClassName: 'bg-destructive/15 text-destructive',
    milestoneText: 'Task timed out',
    notice:
      'Task timed out after 120s of active processing. Completed steps are preserved.',
  },
  disconnected: {
    label: 'Disconnected',
    badgeVariant: 'ghost',
    badgeClassName: 'bg-destructive/15 text-destructive',
    milestoneText: 'Agent disconnected',
    notice: 'Agent disconnected. Pending steps were cancelled.',
  },
};

function renderStepStatusIcon(
  status: StepItemStatus,
  prefersReducedMotion: boolean | null,
) {
  switch (status) {
    case 'completed':
      return (
        <CheckSolidIcon
          title="Completed"
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary-600 dark:text-secondary-400"
        />
      );
    case 'running':
      return (
        <SpinnerIcon
          title="In progress"
          className={
            prefersReducedMotion
              ? 'mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-500 motion-reduce:animate-none'
              : 'mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary-500 motion-reduce:animate-none'
          }
        />
      );
    case 'blocked':
      return (
        <XIcon
          title="Blocked"
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
        />
      );
    case 'skipped':
    case 'pending':
      return (
        <InfoIcon
          title={status === 'skipped' ? 'Not started' : 'Pending'}
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground/45"
        />
      );
  }
}

export const StepProgressCard: React.FC<StepProgressCardProps> = ({
  title,
  status,
  steps,
  isStopping = false,
  onStop,
  emptyNotice,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const config = STATUS_CONFIG[status];
  const canStop =
    (status === 'running' || status === 'waiting-for-user') && Boolean(onStop);

  return (
    <Card
      className="border-primary-200/70 bg-background/90 dark:border-primary-800/60"
      data-testid="assistant-step-progress-card"
    >
      <CardContent className="space-y-2.5 p-3 pt-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold text-foreground break-words">{title}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={config.badgeVariant}
                className={config.badgeClassName}
              >
                {status === 'running' && (
                  <SpinnerIcon
                    title="Running"
                    className={
                      prefersReducedMotion
                        ? 'mr-1 h-3 w-3 shrink-0 motion-reduce:animate-none'
                        : 'mr-1 h-3 w-3 shrink-0 animate-spin motion-reduce:animate-none'
                    }
                  />
                )}
                {config.label}
              </Badge>
            </div>
          </div>

          {canStop && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onStop}
              disabled={isStopping}
              className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
            >
              {isStopping ? 'Stopping…' : 'Stop'}
            </Button>
          )}
        </div>

        {/* Restrained discrete milestone live region — never announces per-step ticks */}
        <p className="sr-only" aria-live="polite">
          {config.milestoneText}
        </p>

        {config.notice && (
          <p className="rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-2 text-[11px] text-foreground/75">
            {config.notice}
          </p>
        )}

        {steps.length > 0 ? (
          <ol className="space-y-1.5">
            {steps.map((step) => (
              <li
                key={step.id}
                className="flex items-start gap-2 rounded-lg border border-foreground/10 bg-background/60 px-2.5 py-1.5"
              >
                {renderStepStatusIcon(step.status, prefersReducedMotion)}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-medium text-foreground break-words">
                    {step.label}
                  </p>
                  {step.maskedTarget && (
                    <p className="truncate font-mono text-[11px] text-foreground/60">
                      {step.maskedTarget}
                    </p>
                  )}
                  {step.note && (
                    <p className="text-[11px] text-foreground/70 break-words">
                      {step.note}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          emptyNotice && (
            <p className="text-[11px] text-foreground/65">{emptyNotice}</p>
          )
        )}
      </CardContent>
    </Card>
  );
};
