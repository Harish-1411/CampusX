import { Award, BookOpen, CalendarCheck, Crown, Flame, GraduationCap, Heart, Medal, Rocket, ShieldCheck, Sparkles, Star, Target, Trophy, Users, Zap, type LucideIcon } from 'lucide-react';
import type { BadgeIcon as BadgeIconName } from '@campusx/shared';
import { cn } from '@/lib/utils';

export const BADGE_ICON_MAP: Record<BadgeIconName, LucideIcon> = {
  award: Award, trophy: Trophy, star: Star, medal: Medal, flame: Flame, rocket: Rocket, target: Target, zap: Zap, 'book-open': BookOpen,
  'graduation-cap': GraduationCap, sparkles: Sparkles, 'shield-check': ShieldCheck, users: Users, 'calendar-check': CalendarCheck, crown: Crown, heart: Heart,
};

/** A badge's icon in a round tile. `locked` greys it out (badge not earned yet). */
export function BadgeIcon({ icon, locked, className }: { icon: string; locked?: boolean; className?: string }) {
  const Icon = BADGE_ICON_MAP[icon as BadgeIconName] ?? Award;
  return (
    <span aria-hidden className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-full', locked ? 'bg-secondary text-muted-foreground' : 'bg-amber-100 text-amber-700', className)}>
      <Icon className="h-6 w-6" />
    </span>
  );
}
