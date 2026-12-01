import type React from 'react';
import { useState } from 'react';
import { CheckSolidIcon, InfoIcon } from '../../../../../assets/svgs';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
} from '../../../../../components';
import type { UndoConflict } from '../../../utils/assistant/undo';

export interface SummaryCompletedItem {
  id: string;
  label: string;
  objectId?: string;
}

export interface TaskSummaryCardProps {
  completedItems: readonly SummaryCompletedItem[];
  blockedItems: readonly string[];
  notStartedItems: readonly string[];
  canUndo: boolean;
  isUndoApplied?: boolean;
  undoConflicts?: readonly UndoConflict[];
  safePatchesCount?: number;
  defaultExpanded?: boolean;
  onOpenItem?: (objectId: string) => void;
  onUndo: () => void;
  onUndoSafeOnly?: () => void;
  onKeepAllData?: () => void;
}

export const TaskSummaryCard: React.FC<TaskSummaryCardProps> = ({
  completedItems,
  blockedItems,
  notStartedItems,
  canUndo,
  isUndoApplied = false,
  undoConflicts = [],
  safePatchesCount = 0,
  defaultExpanded = true,
  onOpenItem,
  onUndo,
  onUndoSafeOnly,
  onKeepAllData,
}) => {
  const hasConflicts = undoConflicts.length > 0;
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isExpanded = expanded || hasConflicts;

  return (
    <Card
      className="border-primary-200/70 bg-background/90 dark:border-primary-800/60"
      data-testid="assistant-task-summary-card"
    >
      <CardContent className="space-y-3 p-3 pt-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-foreground">Task summary</p>
            <Badge variant="secondary">{completedItems.length} completed</Badge>
          </div>
          <div className="flex items-center gap-1.5">
            {!isExpanded && canUndo && !isUndoApplied && (
              <Button type="button" variant="ghost" size="sm" onClick={onUndo}>
                Undo
              </Button>
            )}
            {!hasConflicts && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setExpanded((prev) => !prev)}
                aria-expanded={isExpanded}
              >
                {isExpanded ? 'Hide' : 'Details'}
              </Button>
            )}
          </div>
        </div>

        {isExpanded && (
          <>
            <div className="space-y-1">
              <p className="font-medium text-foreground">Completed</p>
              {completedItems.length > 0 ? (
                <ul className="space-y-1">
                  {completedItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-foreground/10 bg-background/60 px-2.5 py-1.5"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <CheckSolidIcon
                          title="Completed"
                          className="h-3.5 w-3.5 shrink-0 text-secondary-600 dark:text-secondary-400"
                        />
                        <span className="truncate text-foreground">
                          {item.label}
                        </span>
                      </span>
                      {item.objectId && onOpenItem && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenItem(item.objectId!)}
                          className="shrink-0"
                        >
                          Open
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-foreground/60">
                  No workspace changes were committed.
                </p>
              )}
            </div>

            {blockedItems.length > 0 && (
              <div className="space-y-1">
                <p className="font-medium text-destructive">
                  Blocked (not performed)
                </p>
                <ul className="space-y-1 text-foreground/80">
                  {blockedItems.map((item) => (
                    <li
                      key={item}
                      className="rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-1.5"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {notStartedItems.length > 0 && (
              <div className="space-y-1">
                <p className="font-medium text-foreground/75">Not started</p>
                <ul className="space-y-1 text-foreground/65">
                  {notStartedItems.map((item) => (
                    <li
                      key={item}
                      className="rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-1.5"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {hasConflicts && (
              <Alert
                variant="warning"
                title="Conflict detected"
                icon={<InfoIcon title="Undo conflict" className="h-4 w-4" />}
              >
                <div className="space-y-2">
                  <ul className="space-y-1 text-[11px]">
                    {undoConflicts.map((conflict) => (
                      <li key={`${conflict.patchKind}:${conflict.objectId}`}>
                        {conflict.message}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    {safePatchesCount > 0 && onUndoSafeOnly && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onUndoSafeOnly}
                      >
                        Undo safe items only ({safePatchesCount})
                      </Button>
                    )}
                    {onKeepAllData && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onKeepAllData}
                      >
                        Keep all data
                      </Button>
                    )}
                  </div>
                </div>
              </Alert>
            )}

            {(canUndo || isUndoApplied) && !hasConflicts && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-foreground/10 pt-2">
                {isUndoApplied ? (
                  <span className="text-[11px] text-foreground/60">
                    Assistant changes undone.
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onUndo}
                  >
                    Undo assistant changes
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};
