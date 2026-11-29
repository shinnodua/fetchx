import type React from 'react';
import { Badge, Button, Card, CardContent } from '../../../../../components';

export interface DuplicatePickerOption {
  id: string;
  name: string;
  collectionBreadcrumb?: string;
  methodOrKind: string;
  maskedTarget: string;
  updatedHint?: string;
}

export interface DuplicatePickerCardProps {
  options: readonly DuplicatePickerOption[];
  selectedOptionId: string | null;
  expiresAtLabel?: string;
  isExpired?: boolean;
  onSelectOption: (optionId: string) => void;
  onUpdateSelected: () => void;
  onCreateNew: () => void;
  onCancel: () => void;
  onReviewAgain?: () => void;
}

export const DuplicatePickerCard: React.FC<DuplicatePickerCardProps> = ({
  options,
  selectedOptionId,
  expiresAtLabel,
  isExpired = false,
  onSelectOption,
  onUpdateSelected,
  onCreateNew,
  onCancel,
  onReviewAgain,
}) => {
  const handleGroupKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
      return;
    }
    if (options.length === 0 || isExpired) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

    event.preventDefault();
    const currentIndex = options.findIndex(
      (opt) => opt.id === selectedOptionId,
    );
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? 0
        : (currentIndex + delta + options.length) % options.length;
    onSelectOption(options[nextIndex].id);
  };

  return (
    <Card
      className="border-primary-200/80 bg-background/95 dark:border-primary-800/70"
      data-testid="assistant-duplicate-picker-card"
    >
      <CardContent className="space-y-2.5 p-3 pt-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-foreground">
            {isExpired
              ? 'Expired — review required'
              : 'Multiple matches found — choose target'}
          </p>
          {expiresAtLabel && !isExpired && (
            <span className="text-[11px] text-foreground/60">
              {expiresAtLabel}
            </span>
          )}
        </div>

        <div
          role="radiogroup"
          aria-label="Matching local targets"
          onKeyDown={handleGroupKeyDown}
          className="space-y-1.5"
        >
          {options.map((option) => {
            const isSelected = option.id === selectedOptionId;
            return (
              <Button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                variant="ghost"
                size="md"
                disabled={isExpired}
                onClick={() => onSelectOption(option.id)}
                className={
                  isSelected
                    ? 'h-auto w-full justify-start border border-primary-500 bg-primary-50/70 px-2.5 py-2 text-left dark:bg-primary-900/25'
                    : 'h-auto w-full justify-start border border-foreground/10 bg-background/60 px-2.5 py-2 text-left hover:border-foreground/25'
                }
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {option.collectionBreadcrumb && (
                      <span className="text-[11px] text-foreground/60">
                        {option.collectionBreadcrumb}
                      </span>
                    )}
                    <span className="font-medium text-foreground break-words">
                      {option.name}
                    </span>
                    <Badge variant="secondary">{option.methodOrKind}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-foreground/60">
                    <span className="truncate font-mono">
                      {option.maskedTarget}
                    </span>
                    {option.updatedHint && (
                      <span className="shrink-0">{option.updatedHint}</span>
                    )}
                  </div>
                </div>
              </Button>
            );
          })}
        </div>

        {isExpired ? (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            {onReviewAgain && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={onReviewAgain}
              >
                Review again from current state
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCreateNew}
            >
              Create new
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!selectedOptionId}
              onClick={onUpdateSelected}
            >
              Update selected
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
