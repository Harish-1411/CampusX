import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Search, XCircle } from 'lucide-react';
import { VERIFICATION_CODE_PATTERN } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { verifyCertificate, type VerificationResult } from '@/lib/certificates';

/** Pulls the code out of whatever was pasted: a bare code or a full verification link. */
export const extractCode = (raw: string) => {
  const t = raw.trim();
  const m = t.match(/\/verify\/([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/);
  return (m ? m[1]! : t);
};

export default function VerifyCertificate() {
  const { code } = useParams();
  const nav = useNavigate();
  const [input, setInput] = useState(code ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const valid = !!code && VERIFICATION_CODE_PATTERN.test(code);
  const q = useQuery({ queryKey: ['verify', code], queryFn: () => verifyCertificate(code!), enabled: valid, retry: false, staleTime: 0, gcTime: 0 });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const c = extractCode(input);
    if (!VERIFICATION_CODE_PATTERN.test(c)) { setFormError('A verification code has 22 letters, digits, “-” or “_”. Check the code printed under the QR code, or scan the QR code itself.'); return; }
    setFormError(null);
    nav(`/verify/${c}`);
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-16">
      <h1 className="font-display text-3xl font-bold">Verify a certificate</h1>
      <p className="mt-2 text-muted-foreground">Check that a CampusX certificate is genuine and still valid. Scan the QR code on the certificate, or paste its verification code or link below.</p>
      <form onSubmit={submit} className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-end" noValidate>
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="verify-code">Verification code or link</Label>
          <Input id="verify-code" value={input} onChange={(e) => setInput(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={!!formError} aria-describedby={formError ? 'verify-error' : undefined} placeholder="e.g. Qm3x…" />
        </div>
        <Button type="submit"><Search className="h-4 w-4" /> Verify</Button>
      </form>
      {formError && <p id="verify-error" role="alert" className="mt-2 text-sm text-destructive">{formError}</p>}

      <div className="mt-8" aria-live="polite">
        {code && !valid && <Result r={{ status: 'not_found' }} />}
        {valid && q.isLoading && <Card className="p-6"><div role="status" aria-label="Checking certificate" className="space-y-3"><div className="h-6 w-1/2 animate-pulse rounded bg-secondary" /><div className="h-4 w-3/4 animate-pulse rounded bg-secondary" /></div></Card>}
        {valid && q.isError && (
          <Card className="border-amber-300 bg-amber-50 p-6" role="alert">
            <p className="flex items-center gap-2 font-semibold text-amber-900"><AlertTriangle className="h-5 w-5" aria-hidden /> We could not check this certificate</p>
            <p className="mt-1 text-sm text-amber-900">{(q.error as Error).message}</p>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => q.refetch()}>Try again</Button>
          </Card>
        )}
        {valid && q.data && <Result r={q.data} />}
      </div>
      <p className="mt-10 text-xs text-muted-foreground">This page only confirms whether a certificate exists and is valid. It never lists or searches certificates. <Link to="/" className="underline">Back to CampusX</Link></p>
    </div>
  );
}

function Result({ r }: { r: VerificationResult }) {
  if (r.status === 'valid') {
    const rows: [string, string][] = [['Awarded to', r.recipientName], ['Certificate', `${r.title} (${r.typeLabel})`], ['For', r.eventName], ['Issued by', r.collegeName], ['Issue date', new Date(r.issuedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' })], ['Certificate number', r.certificateNumber]];
    return (
      <Card className="border-green-300 bg-green-50 p-6" role="status" data-testid="verify-valid">
        <p className="flex items-center gap-2 text-lg font-semibold text-green-900"><CheckCircle2 className="h-6 w-6" aria-hidden /> Valid certificate</p>
        <p className="mt-1 text-sm text-green-900">This certificate was issued by CampusX and has not been revoked.</p>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">{rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-green-900/80">{k}</dt><dd className="font-medium text-green-950">{v}</dd></div>))}</dl>
      </Card>
    );
  }
  if (r.status === 'revoked') {
    return (
      <Card className="border-red-300 bg-red-50 p-6" role="alert" data-testid="verify-revoked">
        <p className="flex items-center gap-2 text-lg font-semibold text-red-900"><XCircle className="h-6 w-6" aria-hidden /> Certificate revoked</p>
        <p className="mt-1 text-sm text-red-900">{r.message} Do not rely on it.</p>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-red-900/80">Certificate number</dt><dd className="font-medium">{r.certificateNumber}</dd>
          <dt className="text-red-900/80">Issued by</dt><dd className="font-medium">{r.collegeName}</dd>
          {r.revokedAt && <><dt className="text-red-900/80">Revoked on</dt><dd className="font-medium">{new Date(r.revokedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' })}</dd></>}
        </dl>
      </Card>
    );
  }
  return (
    <Card className="border-amber-300 bg-amber-50 p-6" role="alert" data-testid="verify-not-found">
      <p className="flex items-center gap-2 text-lg font-semibold text-amber-900"><AlertTriangle className="h-6 w-6" aria-hidden /> Certificate not found</p>
      <p className="mt-1 text-sm text-amber-900">No certificate matches this code. Check it was copied completely, or ask the holder to share the link from their CampusX account. A missing certificate is not proof it is fake, but it cannot be confirmed here.</p>
    </Card>
  );
}
