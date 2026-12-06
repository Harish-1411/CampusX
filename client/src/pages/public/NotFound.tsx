import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="font-display text-5xl font-semibold text-primary">404</p>
      <h1 className="text-xl font-semibold">This page doesn't exist</h1>
      <p className="text-muted-foreground">The link may be broken or the page may have moved.</p>
      <Button asChild className="mt-2"><Link to="/">Go to home</Link></Button>
    </div>
  );
}
