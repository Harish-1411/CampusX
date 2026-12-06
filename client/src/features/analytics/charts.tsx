import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** recharts is large, so every analytics chart lives here and is lazy-loaded. Each chart has a text equivalent (table or aria-label). */
const PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];
export interface Series { key: string; label: string }

export function TrendLines({ data, series, height = 260, label }: { data: Record<string, any>[]; series: Series[]; height?: number; label: string }) {
  const summary = series.map((s) => `${s.label} total ${data.reduce((a, r) => a + (Number(r[s.key]) || 0), 0)}`).join(', ');
  return (
    <div style={{ height }} className="w-full" role="img" aria-label={`${label}: ${summary} across ${data.length} periods`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="bucket" tick={{ fontSize: 11 }} tickFormatter={(v: string) => v.slice(5)} minTickGap={16} />
          <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
          <Tooltip /><Legend />
          {series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={PALETTE[i % PALETTE.length]} strokeWidth={2} dot={data.length <= 40} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CompareBars({ data, dataKey, nameKey, height = 260, label, unit = '' }: { data: Record<string, any>[]; dataKey: string; nameKey: string; height?: number; label: string; unit?: string }) {
  return (
    <div style={{ height }} className="w-full" role="img" aria-label={`${label}: ${data.map((d) => `${d[nameKey]} ${d[dataKey] ?? 'n/a'}${unit}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
          <YAxis type="category" dataKey={nameKey} width={140} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey={dataKey} name={label} fill="#2563eb" radius={[0, 4, 4, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
