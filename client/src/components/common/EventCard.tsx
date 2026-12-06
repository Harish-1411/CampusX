import { Link } from 'react-router-dom';
import { Globe, MapPin, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { CATEGORY_LABELS, MODE_LABELS, fmtTime, registrationState } from '@/lib/events';
import type { CatalogEvent } from '@/types/api';

export function DateStub({ iso }: { iso: string }) {
  const d = new Date(iso);
  return (
    <div className="flex w-[72px] shrink-0 flex-col items-center justify-center bg-navy py-3 text-white" aria-hidden>
      <span className="text-[11px] font-medium uppercase tracking-widest text-slate-300">{d.toLocaleString(undefined, { month: 'short' })}</span>
      <span className="font-display text-3xl font-semibold leading-none">{d.getDate()}</span>
      <span className="mt-1 text-[11px] text-slate-400">{d.getFullYear()}</span>
    </div>
  );
}

export function SeatMeter({ event }: { event: Pick<CatalogEvent, 'capacity' | 'confirmedCount' | 'waitlistCount' | 'isFull'> }) {
  if (event.capacity == null) return <p className="text-xs text-muted-foreground">Open seating · {event.confirmedCount} registered</p>;
  const pct = Math.min(100, Math.round((event.confirmedCount / event.capacity) * 100));
  return (
    <div>
      <div className="h-1.5 w-full rounded-full bg-secondary" role="img" aria-label={`${event.confirmedCount} of ${event.capacity} seats taken`}>
        <div className={`h-1.5 rounded-full ${event.isFull ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {event.isFull ? `Full${event.waitlistCount ? ` · ${event.waitlistCount} waitlisted` : ''}` : `${event.capacity - event.confirmedCount} of ${event.capacity} seats left`}
      </p>
    </div>
  );
}

export function EventCard({ event }: { event: CatalogEvent }) {
  const state = registrationState(event);
  return (
    <Link to={`/events/${event.slug}`} className="group flex overflow-hidden rounded-lg border bg-card transition hover:border-primary/50 hover:shadow-md">
      <DateStub iso={event.startAt} />
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-primary">{CATEGORY_LABELS[event.category]}</p>
          <h3 className="mt-0.5 line-clamp-2 font-display text-lg font-semibold leading-snug group-hover:text-primary">{event.title}</h3>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{event.college?.name ?? 'Independent organiser'}</p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <li className="flex items-center gap-1">{event.mode === 'online' ? <Globe className="h-3.5 w-3.5" aria-hidden /> : <MapPin className="h-3.5 w-3.5" aria-hidden />}{MODE_LABELS[event.mode]}{event.venueName && event.mode !== 'online' ? ` · ${event.venueName}` : ''}</li>
          <li>{fmtTime(event.startAt)}</li>
          {event.participationType === 'team' && event.teamSize && <li className="flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden />Teams of {event.teamSize.min === event.teamSize.max ? event.teamSize.max : `${event.teamSize.min}–${event.teamSize.max}`}</li>}
        </ul>
        <div className="mt-auto flex items-end justify-between gap-3">
          <div className="min-w-0 flex-1"><SeatMeter event={event} /></div>
          <Badge variant={state.tone}>{state.label}</Badge>
        </div>
      </div>
    </Link>
  );
}

export function EventCardSkeleton() {
  return (
    <div className="flex overflow-hidden rounded-lg border bg-card" aria-hidden>
      <div className="w-[72px] animate-pulse bg-secondary" />
      <div className="flex-1 space-y-3 p-4">
        <div className="h-3 w-24 animate-pulse rounded bg-secondary" />
        <div className="h-5 w-4/5 animate-pulse rounded bg-secondary" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-secondary" />
        <div className="h-8 w-full animate-pulse rounded bg-secondary" />
      </div>
    </div>
  );
}
