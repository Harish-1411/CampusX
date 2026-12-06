import { Bell, CalendarDays, Megaphone, MessageSquare, QrCode, UsersRound, type LucideIcon } from 'lucide-react';
import type { NotificationCategory } from '@campusx/shared';

export const CATEGORY_ICON: Record<NotificationCategory, LucideIcon> = { chat: MessageSquare, event: CalendarDays, attendance: QrCode, team: UsersRound, announcement: Megaphone, system: Bell };
