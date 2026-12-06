import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** All charts live here so recharts (large) is loaded only on pages that draw one. Every chart has a text equivalent next to it. */
const colour = (v: number) => (v >= 75 ? '#16a34a' : v >= 50 ? '#f59e0b' : '#dc2626');

export function CategoryBars({ data }: { data: { label: string; score: number }[] }) {
  return (
    <div className="h-72 w-full" role="img" aria-label={`ATS category scores: ${data.map((d) => `${d.label} ${d.score}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} />
          <YAxis type="category" dataKey="label" width={132} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey="score" name="Score" radius={[0, 4, 4, 0]} fill="#2563eb" shape={(p: any) => <rect x={p.x} y={p.y} width={p.width} height={p.height} rx={4} fill={colour(p.payload.score)} />} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendChart({ data }: { data: { label: string; completeness: number | null; ats: number | null }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label={`Resume score trend across ${data.length} analyses`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
          <Tooltip /><Legend />
          <Line type="monotone" dataKey="ats" name="ATS estimate" stroke="#2563eb" strokeWidth={2} dot connectNulls />
          <Line type="monotone" dataKey="completeness" name="Completeness" stroke="#16a34a" strokeWidth={2} dot connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SkillsRadar({ data }: { data: { label: string; percent: number }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label={`Skills coverage: ${data.map((d) => `${d.label} ${d.percent}%`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="75%">
          <PolarGrid /><PolarAngleAxis dataKey="label" tick={{ fontSize: 12 }} /><PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
          <Radar dataKey="percent" name="Coverage %" stroke="#2563eb" fill="#2563eb" fillOpacity={0.3} /><Tooltip />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TopicBars({ data }: { data: { label: string; average: number }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label={`Average interview score by topic: ${data.map((d) => `${d.label} ${d.average} of 10`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} /><YAxis domain={[0, 10]} tick={{ fontSize: 11 }} /><Tooltip />
          <Bar dataKey="average" name="Average score (0-10)" radius={[4, 4, 0, 0]} shape={(p: any) => <rect x={p.x} y={p.y} width={p.width} height={p.height} rx={4} fill={colour(p.payload.average * 10)} />} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SessionTrend({ data }: { data: { label: string; score: number }[] }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={`Interview scores over time: ${data.map((d) => d.score).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis domain={[0, 100]} tick={{ fontSize: 11 }} /><Tooltip />
          <Line type="monotone" dataKey="score" name="Score" stroke="#2563eb" strokeWidth={2} dot />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function UsageChart({ data }: { data: { label: string; requests: number; tokens: number }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label="AI requests per day over the last 30 days">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip />
          <Area type="monotone" dataKey="requests" name="Requests" stroke="#2563eb" fill="#2563eb" fillOpacity={0.15} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
