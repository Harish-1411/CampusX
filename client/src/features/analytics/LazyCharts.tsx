import { Suspense, lazy, type ComponentProps, type ComponentType } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

type Charts = typeof import('./charts');
function lazyChart<K extends keyof Charts>(name: K) {
  const C = lazy(() => import('./charts').then((m) => ({ default: m[name] as unknown as ComponentType<any> })));
  return (props: ComponentProps<Charts[K]>) => (
    <Suspense fallback={<Skeleton className="h-64 w-full" aria-busy="true" aria-label="Loading chart" />}><C {...props} /></Suspense>
  );
}
export const TrendLines = lazyChart('TrendLines');
export const CompareBars = lazyChart('CompareBars');
