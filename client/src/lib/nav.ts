import { Bell, Briefcase, Building2, CalendarDays, Gauge, Layers, LayoutDashboard, Map, MessageSquare, MessagesSquare, QrCode, School, ScrollText, Sparkles, Target, Ticket, UserCircle, Users, UsersRound, FileText, Bot, Award, Trophy, BadgeCheck, BarChart3, Download, Server, Activity, Gauge as GaugeIcon, type LucideIcon } from 'lucide-react';
import { ROLES, type Role } from '@campusx/shared';

export interface NavItem { to: string; label: string; icon: LucideIcon; roles: readonly Role[]; end?: boolean; badge?: 'chat'; /** Items sharing a group are listed together under a small heading. */ group?: string }

/** UI convenience only — every route is protected again by the API. */
export const NAV: NavItem[] = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, roles: ROLES, end: true },
  { to: '/app/messages', label: 'Messages', icon: MessageSquare, roles: ROLES, badge: 'chat' },
  { to: '/app/notifications', label: 'Notifications', icon: Bell, roles: ROLES },
  { to: '/app/colleges', label: 'Colleges', icon: Building2, roles: ['super_admin'] },
  { to: '/app/events', label: 'Events', icon: CalendarDays, roles: ['college_admin', 'organizer'] },
  { to: '/app/registrations', label: 'My registrations', icon: Ticket, roles: ['student'] },
  { to: '/app/teams', label: 'My teams', icon: UsersRound, roles: ['student'] },
  { to: '/app/attendance', label: 'My attendance', icon: QrCode, roles: ['student'] },
  { to: '/app/certificates', label: 'My certificates', icon: Award, roles: ['student'], end: true },
  { to: '/app/achievements', label: 'Points & badges', icon: BadgeCheck, roles: ['student'] },
  { to: '/app/ai', label: 'Career hub', icon: Sparkles, roles: ['student'], end: true, group: 'AI & Career' },
  { to: '/app/ai/assistant', label: 'AI assistant', icon: Bot, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/resumes', label: 'Resume analyzer', icon: FileText, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/jobs', label: 'Job matcher', icon: Briefcase, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/skills', label: 'Skills gap', icon: Target, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/interviews', label: 'Interview prep', icon: MessagesSquare, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/roadmap', label: 'Career roadmap', icon: Map, roles: ['student'], group: 'AI & Career' },
  { to: '/app/ai/usage', label: 'AI usage', icon: Gauge, roles: ['student', 'college_admin'], group: 'AI & Career' },
  { to: '/app/certificates/manage', label: 'Certificates', icon: Award, roles: ['college_admin', 'organizer', 'super_admin'] },
  { to: '/app/gamification', label: 'Points & badges', icon: BadgeCheck, roles: ['college_admin'] },
  { to: '/app/leaderboard', label: 'Leaderboard', icon: Trophy, roles: ['student', 'organizer', 'college_admin', 'super_admin'] },
  { to: '/app/departments', label: 'Departments', icon: Layers, roles: ['college_admin'] },
  { to: '/app/users', label: 'People', icon: Users, roles: ['super_admin', 'college_admin'] },
  { to: '/app/college', label: 'College profile', icon: School, roles: ['college_admin'] },
  { to: '/app/analytics', label: 'Analytics', icon: BarChart3, roles: ['college_admin', 'super_admin'], group: 'Insights' },
  { to: '/app/my-analytics', label: 'My analytics', icon: BarChart3, roles: ['student'] },
  { to: '/app/reports', label: 'Reports & exports', icon: Download, roles: ['college_admin', 'super_admin'], group: 'Insights' },
  { to: '/app/usage', label: 'Usage & limits', icon: GaugeIcon, roles: ['college_admin'], group: 'Insights' },
  { to: '/app/platform', label: 'Platform admin', icon: Server, roles: ['super_admin'], end: true, group: 'Platform' },
  { to: '/app/platform/tenants', label: 'Tenants', icon: Building2, roles: ['super_admin'], group: 'Platform' },
  { to: '/app/platform/operations', label: 'Operations', icon: Activity, roles: ['super_admin'], group: 'Platform' },
  { to: '/app/audit', label: 'Audit log', icon: ScrollText, roles: ['super_admin', 'college_admin'] },
  { to: '/app/profile', label: 'My profile', icon: UserCircle, roles: ROLES },
];
