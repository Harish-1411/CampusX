import { Suspense, lazy, type ComponentProps, type ComponentType } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

type Charts = typeof import('./charts');
function lazyChart<K extends keyof Charts>(name: K) {
  const C = lazy(() => import('./charts').then((m) => ({ default: m[name] as unknown as ComponentType<any> })));
  return (props: ComponentProps<Charts[K]>) => (
    <Suspense fallback={<Skeleton className="h-64 w-full" aria-busy="true" aria-label="Loading chart" />}><C {...props} /></Suspense>
  );
}

export const CategoryBars = lazyChart('CategoryBars');
export const TrendChart = lazyChart('TrendChart');
export const SkillsRadar = lazyChart('SkillsRadar');
export const TopicBars = lazyChart('TopicBars');
export const SessionTrend = lazyChart('SessionTrend');
export const UsageChart = lazyChart('UsageChart');
