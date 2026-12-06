import { api } from '@/lib/api';
import type { BadgeCriteria, BadgeIcon, LeaderboardPeriod, LeaderboardVisibility, PointRuleKey } from '@campusx/shared';
import type { PageMeta } from '@/types/api';

type Q = Record<string, unknown>;
const unwrap = async <T>(p: Promise<{ data: T }>) => (await p).data;
const paged = async <T>(p: Promise<{ data: T[]; meta?: PageMeta }>) => { const r = await p; return { data: r.data, meta: r.meta as PageMeta }; };
const G = '/gamification';

export interface RuleView { key: PointRuleKey; label: string; description: string; group: 'events' | 'career'; points: number; active: boolean; maxPerUser: number | null; isDefault?: boolean; defaultPoints?: number; defaultMaxPerUser?: number | null }
export interface EarnedBadge { id: string; badgeId: string | null; key: string; name: string; description: string; icon: BadgeIcon; awardedAt: string; reason: string | null }
export interface BadgeProgress { badgeId: string; key: string; name: string; description: string; icon: BadgeIcon; criteriaText: string; current: number; threshold: number; percent: number }
export interface MyProfile {
  totalPoints: number; awardCount: number; monthlyPoints: number; rank: { rank: number; of: number } | null; hasCollege: boolean;
  leaderboardVisibility: LeaderboardVisibility; badges: EarnedBadge[]; progress: BadgeProgress[]; rules: Omit<RuleView, 'isDefault'>[];
}
export interface AwardRow { id: string; kind: 'points' | 'badge'; title: string; points: number; ruleKey: string | null; badge: string | null; reason: string | null; eventId: string | null; awardedAt: string; student?: { id: string; name: string; rollNumber: string | null } | null }
export interface BadgeDef { id: string; key: string; name: string; description: string; icon: BadgeIcon; active: boolean; isDefault: boolean; criteria: BadgeCriteria; criteriaText: string; awardedCount?: number }
export interface BadgeInput { name: string; description: string; icon: BadgeIcon; criteria: BadgeCriteria; active?: boolean }
export interface BoardEntry { rank: number; points: number; awards: number; isMe: boolean; anonymous: boolean; name: string; department: string | null; college?: string | null; userId?: string }
export interface BoardResult { data: BoardEntry[]; meta: PageMeta; me: BoardEntry | null; period: LeaderboardPeriod; label: string; privacyNote: string }
export interface SyncSummary { checked: number; awarded: number; byRule: Record<string, number>; points: number; newBadges: string[] }
export interface GamificationReport {
  totals: { pointsAwarded: number; awards: number; activeStudents: number; students: number; badgesAwarded: number };
  byRule: { ruleKey: string; label: string; awards: number; points: number }[]; badges: { key: string; name: string; awarded: number }[]; last30Days: { date: string; points: number }[];
}

export const gamificationApi = {
  profile: () => unwrap(api<MyProfile>(`${G}/me/profile`)),
  refresh: () => unwrap(api<SyncSummary>(`${G}/me/refresh`, { method: 'POST' })),
  history: (query: Q) => paged(api<AwardRow[]>(`${G}/me/history`, { query })),
  setVisibility: (leaderboardVisibility: LeaderboardVisibility) => unwrap(api<{ leaderboardVisibility: LeaderboardVisibility }>(`${G}/me/settings`, { method: 'PATCH', body: { leaderboardVisibility } })),
  rules: () => unwrap(api<RuleView[]>(`${G}/rules`)),
  updateRule: (key: PointRuleKey, body: { points?: number; active?: boolean; maxPerUser?: number | null }) => unwrap(api<RuleView>(`${G}/rules/${key}`, { method: 'PATCH', body })),
  badges: (all = false) => unwrap(api<BadgeDef[]>(`${G}/badges`, { query: all ? { all: 'true' } : {} })),
  createBadge: (body: BadgeInput) => unwrap(api<BadgeDef>(`${G}/badges`, { method: 'POST', body })),
  updateBadge: (id: string, body: Partial<BadgeInput>) => unwrap(api<BadgeDef>(`${G}/badges/${id}`, { method: 'PATCH', body })),
  awards: (query: Q) => paged(api<AwardRow[]>(`${G}/awards`, { query })),
  report: () => unwrap(api<GamificationReport>(`${G}/reports/summary`)),
  syncEvent: (eventId: string) => unwrap(api<SyncSummary>(`${G}/events/${eventId}/sync`, { method: 'POST' })),
  leaderboard: async (query: Q): Promise<BoardResult> => {
    const r = await api<BoardEntry[]>(`${G}/leaderboard`, { query });
    return { data: r.data, meta: r.meta as PageMeta, me: r.raw?.me ?? null, period: r.raw?.period, label: r.raw?.label, privacyNote: r.raw?.privacyNote };
  },
};
