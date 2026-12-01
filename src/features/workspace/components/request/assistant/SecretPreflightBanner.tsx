import type React from 'react';
import { InfoIcon } from '../../../../../assets/svgs';
import { Alert, Button } from '../../../../../components';
import type { SecretFinding } from '../../../utils/assistant/secrets';

export interface SecretPreflightBannerProps {
  findings: readonly SecretFinding[];
  onEditMessage: () => void;
  onRemoveDetectedText: () => void;
  onReplaceWithPlaceholder: () => void;
  onOpenEnvironments?: () => void;
}

export const SecretPreflightBanner: React.FC<SecretPreflightBannerProps> = ({
  findings,
  onEditMessage,
  onRemoveDetectedText,
  onReplaceWithPlaceholder,
  onOpenEnvironments,
}) => {
  if (findings.length === 0) {
    return null;
  }

  return (
    <Alert
      role="alert"
      variant="warning"
      title="Possible credential detected — message not sent"
      icon={<InfoIcon title="Credential warning" className="h-4 w-4" />}
      className="text-xs"
      data-testid="assistant-secret-preflight-banner"
    >
      <div className="space-y-2">
        <p>
          For your security, do not paste secrets or tokens into assistant chat.
          This message was not saved or sent to the agent. (Note: automated
          detection cannot catch every secret.)
        </p>

        <ul className="space-y-0.5 text-[11px] opacity-90">
          {findings.map((finding) => (
            <li key={finding.label}>
              <span className="font-medium">{finding.label}:</span>{' '}
              {finding.hint}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onEditMessage}
          >
            Edit message
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRemoveDetectedText}
          >
            Remove detected text
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onReplaceWithPlaceholder}
          >
            {'Replace with {{PLACEHOLDER}}'}
          </Button>
          {onOpenEnvironments && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenEnvironments}
            >
              Open Environments
            </Button>
          )}
        </div>
      </div>
    </Alert>
  );
};
