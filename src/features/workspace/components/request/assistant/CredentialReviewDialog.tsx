import React from 'react';
import { InfoIcon } from '../../../../../assets/svgs';
import { Alert, Badge, Button, Dialog } from '../../../../../components';

export interface CredentialEndpointSummary {
  origin: string;
  scheme: string;
  port: string;
}

export interface CredentialReviewDialogProps {
  isOpen: boolean;
  previousEndpoint: CredentialEndpointSummary | null;
  newEndpoint: CredentialEndpointSummary;
  method: string;
  credentialSlot: string;
  maskedVariableRef: string;
  web3Context?: {
    network: string;
    contractOrRecipient: string;
  };
  onCancel: () => void;
  onAllow: () => void;
}

function formatEndpoint(endpoint: CredentialEndpointSummary | null): string {
  if (!endpoint) return 'None / Unverified';
  return `${endpoint.scheme}://${endpoint.origin}:${endpoint.port}`;
}

export const CredentialReviewContent: React.FC<
  Omit<CredentialReviewDialogProps, 'isOpen'> & {
    cancelButtonRef?: React.RefObject<HTMLButtonElement | null>;
  }
> = ({
  previousEndpoint,
  newEndpoint,
  method,
  credentialSlot,
  maskedVariableRef,
  web3Context,
  cancelButtonRef,
  onCancel,
  onAllow,
}) => {
  const isSchemeDowngrade =
    previousEndpoint?.scheme === 'https' && newEndpoint.scheme === 'http';
  const isOriginChanged =
    previousEndpoint !== null &&
    (previousEndpoint.origin !== newEndpoint.origin ||
      previousEndpoint.port !== newEndpoint.port ||
      previousEndpoint.scheme !== newEndpoint.scheme);

  const newRowClassName = isSchemeDowngrade
    ? 'rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-destructive'
    : isOriginChanged
      ? 'rounded-lg border border-primary-300/70 bg-primary-50/60 px-2.5 py-2 dark:border-primary-800/60 dark:bg-primary-900/20'
      : 'rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-2';

  return (
    <div className="space-y-4 text-xs">
      <Alert
        variant="warning"
        title="Binding approval required"
        icon={<InfoIcon title="Warning" className="h-4 w-4" />}
      >
        Credentials will not be sent to this destination until you approve this
        binding.
      </Alert>

      <div className="space-y-2 rounded-xl border border-foreground/10 bg-background/80 p-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-2">
            <p className="text-[11px] font-medium text-foreground/60">
              Previous destination
            </p>
            <p className="mt-0.5 font-mono text-foreground break-all">
              {formatEndpoint(previousEndpoint)}
            </p>
          </div>
          <div className={newRowClassName}>
            <div className="flex items-center justify-between gap-1">
              <p className="text-[11px] font-medium opacity-80">
                New destination
              </p>
              {isSchemeDowngrade && (
                <Badge
                  variant="ghost"
                  className="bg-destructive/15 text-destructive"
                >
                  HTTP downgrade
                </Badge>
              )}
            </div>
            <p className="mt-0.5 font-mono break-all">
              {formatEndpoint(newEndpoint)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 border-t border-foreground/10 pt-2 sm:grid-cols-2">
          <div>
            <p className="text-[11px] text-foreground/60">Method</p>
            <p className="mt-0.5 font-medium text-foreground">{method}</p>
          </div>
          <div>
            <p className="text-[11px] text-foreground/60">Credential slot</p>
            <p className="mt-0.5 font-medium text-foreground break-words">
              {credentialSlot}
            </p>
          </div>
        </div>

        {web3Context && (
          <div className="grid grid-cols-1 gap-2 border-t border-foreground/10 pt-2 sm:grid-cols-2">
            <div>
              <p className="text-[11px] text-foreground/60">Web3 network</p>
              <p className="mt-0.5 font-medium text-foreground">
                {web3Context.network}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-foreground/60">
                Contract / Recipient
              </p>
              <p className="mt-0.5 font-mono text-foreground break-all">
                {web3Context.contractOrRecipient}
              </p>
            </div>
          </div>
        )}

        <div className="border-t border-foreground/10 pt-2">
          <p className="text-[11px] text-foreground/60">
            Credential reference (masked)
          </p>
          <p className="mt-0.5 font-mono font-medium text-foreground">
            {maskedVariableRef}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-foreground/10 pt-3">
        <Button
          ref={cancelButtonRef}
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
        >
          Cancel (keep protected)
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={onAllow}>
          Allow credential for this destination
        </Button>
      </div>
    </div>
  );
};

export const CredentialReviewDialog: React.FC<CredentialReviewDialogProps> = ({
  isOpen,
  previousEndpoint,
  newEndpoint,
  method,
  credentialSlot,
  maskedVariableRef,
  web3Context,
  onCancel,
  onAllow,
}) => {
  const cancelButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const timer = setTimeout(() => {
        cancelButtonRef.current?.focus({ preventScroll: true });
      }, 0);
      return () => clearTimeout(timer);
    }

    if (previousFocusRef.current) {
      previousFocusRef.current.focus({ preventScroll: true });
      previousFocusRef.current = null;
    }
    return undefined;
  }, [isOpen]);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onCancel}
      title="Review credential access before use"
      description="Confirm destination and credential slot before sending."
      className="max-w-lg"
    >
      <CredentialReviewContent
        previousEndpoint={previousEndpoint}
        newEndpoint={newEndpoint}
        method={method}
        credentialSlot={credentialSlot}
        maskedVariableRef={maskedVariableRef}
        web3Context={web3Context}
        cancelButtonRef={cancelButtonRef}
        onCancel={onCancel}
        onAllow={onAllow}
      />
    </Dialog>
  );
};
