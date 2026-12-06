import { Area, Bar, CartesianGrid, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AttendanceSummary } from '@/lib/attendance';

/** Live attendance chart: per-interval check-ins/outs as bars, cumulative check-ins as an area. Lazy-loaded (recharts is large). */
export default function AttendanceChart({ timeline, binMinutes }: { timeline: AttendanceSummary['timeline']; binMinutes: number }) {
  let cumulative = 0;
  const data = timeline.map((p) => {
    cumulative += p.checkIns;
    const d = new Date(p.t);
    return { label: d.toLocaleString(undefined, binMinutes >= 60 ? { month: 'short', day: 'numeric', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' }), checkIns: p.checkIns, checkOuts: p.checkOuts, total: cumulative };
  });
  return (
    <div className="h-72 w-full" role="img" aria-label={`Attendance over time in ${binMinutes} minute intervals`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend />
          <Area type="monotone" dataKey="total" name="Total checked in" stroke="#4f46e5" fill="#4f46e5" fillOpacity={0.12} />
          <Bar dataKey="checkIns" name="Check-ins" fill="#16a34a" radius={[3, 3, 0, 0]} />
          <Bar dataKey="checkOuts" name="Check-outs" fill="#94a3b8" radius={[3, 3, 0, 0]} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
