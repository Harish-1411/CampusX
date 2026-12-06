import mongoose from 'mongoose';
import { TENANT_INFO_META, TENANT_LIMIT_KEYS, TENANT_LIMIT_META, usageState, type TenantInfoKey, type TenantLimitKey, type UsageState } from '@campusx/shared';
import { College, Department, Registration } from '../../models';
import { Errors } from '../../utils/errors';
import { getTenantConfig, type TenantConfigView } from './tenant.config';
import { aiRequestsThisMonth, countResource, utcMonth } from './tenant.limits';

const oid = (v: string) => new mongoose.Types.ObjectId(v);

export interface UsageRow { key: TenantLimitKey; label: string; unit: string; description: string; enforcedBy: string; used: number; limit: number | null; percent: number | null; state: UsageState; enforced: true }
export interface InfoRow { key: TenantInfoKey; label: string; description: string; used: number; limit: null; enforced: false }
export interface TenantUsageView {
  college: { id: string; name: string; code: string; status: string };
  period: string;
  generatedAt: string;
  limits: UsageRow[];
  info: InfoRow[];
  features: TenantConfigView['features'];
  configured: boolean;
  warnings: { key: string; level: 'warning' | 'reached' | 'over'; message: string }[];
}

async function usedFor(collegeId: string, key: TenantLimitKey) {
  return key === 'maxAiRequestsPerMonth' ? aiRequestsThisMonth(collegeId) : countResource(collegeId, key);
}

export async function getTenantUsage(collegeId: string): Promise<TenantUsageView> {
  if (!mongoose.isValidObjectId(collegeId)) throw Errors.notFound();
  const college = await College.findById(collegeId).select('name code status').lean();
  if (!college) throw Errors.notFound();
  const [cfg, used, regs, depts] = await Promise.all([
    getTenantConfig(collegeId),
    Promise.all(TENANT_LIMIT_KEYS.map((k) => usedFor(collegeId, k))),
    Registration.countDocuments({ collegeId: oid(collegeId), status: 'confirmed' }),
    Department.countDocuments({ collegeId: oid(collegeId), isActive: true }),
  ]);
  const limits: UsageRow[] = TENANT_LIMIT_KEYS.map((key, i) => {
    const limit = cfg.limits[key];
    const u = used[i]!;
    return { key, ...TENANT_LIMIT_META[key], used: u, limit, percent: limit && limit > 0 ? Math.min(100, Math.round((u / limit) * 100)) : limit === 0 ? 100 : null, state: usageState(u, limit), enforced: true as const };
  });
  const warnings = limits.flatMap((r): TenantUsageView['warnings'] => {
    if (r.state === 'warning') return [{ key: r.key, level: 'warning', message: `${r.label}: ${r.used.toLocaleString('en-US')} of ${r.limit!.toLocaleString('en-US')} used.` }];
    if (r.state === 'reached') return [{ key: r.key, level: 'reached', message: `${r.label}: the limit of ${r.limit!.toLocaleString('en-US')} has been reached. Nothing more can be added until it is raised.` }];
    if (r.state === 'over') return [{ key: r.key, level: 'over', message: `${r.label}: ${r.used.toLocaleString('en-US')} in use, above the limit of ${r.limit!.toLocaleString('en-US')}. Existing data is kept; nothing new can be added.` }];
    return [];
  });
  const info: InfoRow[] = [
    { key: 'registrations', ...TENANT_INFO_META.registrations, used: regs, limit: null, enforced: false },
    { key: 'departments', ...TENANT_INFO_META.departments, used: depts, limit: null, enforced: false },
  ];
  return { college: { id: String(college._id), name: college.name, code: college.code, status: college.status }, period: utcMonth(), generatedAt: new Date().toISOString(), limits, info, features: cfg.features, configured: cfg.configured, warnings };
}
