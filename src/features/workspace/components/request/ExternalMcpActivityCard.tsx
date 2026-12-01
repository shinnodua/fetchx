import type React from 'react';
import { Badge, Button, Card } from '../../../../components';
import type { ExternalMcpActivity } from '../../hooks/useExternalMcpBridge';

export interface ExternalMcpActivityCardProps {
  activity: ExternalMcpActivity;
  canOpenObject: boolean;
  canUndo: boolean;
  onOpenObject: (objectId: string) => void;
  onUndo: () => void;
  onDismiss: () => void;
}

export const ExternalMcpActivityCard: React.FC<
  ExternalMcpActivityCardProps
> = ({ activity, canOpenObject, canUndo, onOpenObject, onUndo, onDismiss }) => (
  <Card className="space-y-2 border-primary-200/70 bg-background/85 p-3 text-xs dark:border-primary-800/60">
    <div className="flex items-center justify-between gap-2">
      <Badge variant="secondary">External MCP</Badge>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onDismiss}
        className="h-6 px-2 text-xs"
      >
        Dismiss
      </Button>
    </div>
    <p className="font-medium text-foreground">
      {activity.toolName} • {activity.safeMessage}
    </p>
    {activity.mutationCount > 0 && (
      <p className="text-foreground/60">
        {activity.mutationCount} workspace{' '}
        {activity.mutationCount === 1 ? 'change' : 'changes'}
      </p>
    )}
    <div className="flex flex-wrap gap-2">
      {canOpenObject && activity.objectId && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => activity.objectId && onOpenObject(activity.objectId)}
        >
          Open
        </Button>
      )}
      {activity.mutationCount > 0 && canUndo && (
        <Button type="button" variant="outline" size="sm" onClick={onUndo}>
          Undo external change
        </Button>
      )}
    </div>
  </Card>
);
