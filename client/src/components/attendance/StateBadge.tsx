import { STATE_LABELS, type AttendanceState } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';

const TONE: Record<AttendanceState, 'success' | 'warning' | 'danger' | 'muted' | 'default'> = {
  pending: 'muted', checked_in: 'success', checked_out: 'default', absent: 'danger', excused: 'warning',
};

export function StateBadge({ state, late, manual }: { state: AttendanceState; late?: boolean; manual?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={TONE[state]}>{STATE_LABELS[state]}</Badge>
      {late && <Badge variant="warning">Late</Badge>}
      {manual && <Badge variant="muted" title="Changed or recorded manually">Manual</Badge>}
    </span>
  );
}
