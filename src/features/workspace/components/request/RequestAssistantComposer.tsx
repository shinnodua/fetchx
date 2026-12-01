import { Button, Textarea } from '../../../../components';
import { useEnvironmentStore } from '../../../../store';
import type { RequestAssistantController } from '../../hooks/requestAssistantControllerTypes';
import { DuplicatePickerCard, SecretPreflightBanner } from './assistant';

interface RequestAssistantComposerProps {
  controller: RequestAssistantController;
}

export function RequestAssistantComposer({
  controller,
}: RequestAssistantComposerProps) {
  const {
    clearSecretPreflightFindings,
    composerState,
    composerValue,
    handleClose,
    handleCreateDuplicateRequest,
    handleSend,
    handleUpdateDuplicateRequest,
    isSending,
    pendingDuplicateRequest,
    secretPreflightFindings,
    selectedAgent,
    setComposerValue,
  } = controller;

  return (
    <div className="border-t border-primary-200/70 bg-secondary-50/55 p-4 dark:border-primary-800/60 dark:bg-secondary-900/15">
      {secretPreflightFindings.length > 0 && (
        <div className="mb-3">
          <SecretPreflightBanner
            findings={secretPreflightFindings}
            onEditMessage={clearSecretPreflightFindings}
            onRemoveDetectedText={() => {
              setComposerValue('');
              clearSecretPreflightFindings();
            }}
            onReplaceWithPlaceholder={() => {
              setComposerValue('{{SECRET_TOKEN}}');
              clearSecretPreflightFindings();
            }}
            onOpenEnvironments={() =>
              useEnvironmentStore.getState().setManageEnvOpen(true)
            }
          />
        </div>
      )}
      {pendingDuplicateRequest && (
        <div className="mb-3">
          <DuplicatePickerCard
            options={[
              {
                id: pendingDuplicateRequest.existingRequest.id,
                name: pendingDuplicateRequest.existingRequest.name,
                methodOrKind: pendingDuplicateRequest.existingRequest.type,
                maskedTarget: pendingDuplicateRequest.existingRequest.target,
              },
            ]}
            selectedOptionId={pendingDuplicateRequest.existingRequest.id}
            onSelectOption={() => {}}
            onUpdateSelected={handleUpdateDuplicateRequest}
            onCreateNew={handleCreateDuplicateRequest}
            onCancel={handleCreateDuplicateRequest}
          />
        </div>
      )}
      <Textarea
        value={composerValue}
        onChange={(event) => setComposerValue(event.target.value)}
        disabled={composerState.disabled}
        placeholder={
          selectedAgent
            ? 'Ask to create, search, or open a request, e.g. “Find and open GitHub users.”'
            : 'Connect a local agent first.'
        }
        className="min-h-[88px] resize-none"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void handleSend();
          }
        }}
      />
      <div className="mt-3 flex items-center justify-between gap-3">
        <span aria-live="polite" className="text-xs text-foreground/45">
          {composerState.status}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={handleClose}
            className="h-10 px-3"
          >
            Close
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleSend}
            disabled={
              composerState.disabled || !composerValue.trim() || isSending
            }
            isLoading={isSending}
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
