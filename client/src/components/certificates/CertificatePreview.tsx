import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { DEFAULT_ACCENT_COLOR } from '@campusx/shared';

export interface PreviewData {
  title: string; recipientName: string; collegeName: string; bodyText: string; typeLabel?: string; certificateNumber: string; verifyUrl?: string | null;
  issuedAt?: string | null; accentColor?: string | null; signatoryName?: string | null; signatoryTitle?: string | null; footerText?: string | null; sample?: boolean; revoked?: boolean;
}

/** On-screen rendition of a certificate. The downloadable PDF is the official copy; this mirrors its content for preview. */
export function CertificatePreview({ data }: { data: PreviewData }) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(data.accentColor ?? '') ? data.accentColor! : DEFAULT_ACCENT_COLOR;
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!data.verifyUrl) { setQr(null); return; }
    QRCode.toDataURL(data.verifyUrl, { margin: 1, width: 160, errorCorrectionLevel: 'M' }).then((u: string) => { if (live) setQr(u); }).catch(() => { if (live) setQr(null); });
    return () => { live = false; };
  }, [data.verifyUrl]);
  const issued = data.issuedAt ? new Date(data.issuedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;

  return (
    <figure aria-label={`Certificate preview: ${data.title} for ${data.recipientName}`} className="relative mx-auto aspect-[1.414/1] w-full max-w-3xl overflow-hidden rounded-md bg-white p-3 text-slate-900 shadow-md" style={{ border: `6px solid ${accent}` }}>
      <div className="flex h-full flex-col items-center justify-between rounded-sm border px-5 py-4 text-center sm:px-10 sm:py-6" style={{ borderColor: accent }}>
        <div className="w-full">
          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 sm:text-xs">{data.collegeName}</p>
          <h2 className="mt-1 font-display text-xl font-bold sm:text-3xl" style={{ color: accent }}>{data.title}</h2>
        </div>
        <div className="w-full">
          <p className="text-xs italic text-slate-500 sm:text-sm">This is to certify that</p>
          <p className="mt-1 break-words border-b border-slate-300 pb-1 font-display text-lg font-bold sm:text-3xl" data-testid="preview-recipient">{data.recipientName}</p>
          <p className="mx-auto mt-2 max-w-xl text-[11px] leading-snug text-slate-700 sm:text-sm">{data.bodyText}</p>
          {(issued || data.typeLabel) && <p className="mt-2 text-[10px] text-slate-500 sm:text-xs">{[issued && `Issued on ${issued}`, data.typeLabel].filter(Boolean).join('  •  ')}</p>}
        </div>
        <div className="flex w-full items-end justify-between gap-2 text-left">
          <div className="min-w-0 text-[10px] sm:text-xs">
            <div className="mb-1 h-px w-24 bg-slate-500 sm:w-36" />
            <p className="font-semibold">{data.signatoryName || 'Authorised signatory'}</p>
            {data.signatoryTitle && <p className="text-slate-500">{data.signatoryTitle}</p>}
          </div>
          <div className="text-center text-[9px] text-slate-500 sm:text-[11px]">
            <p className="font-semibold text-slate-800">No. {data.certificateNumber}</p>
            {data.footerText && <p className="italic">{data.footerText}</p>}
          </div>
          <div className="flex w-16 flex-col items-center sm:w-20">
            {qr ? <img src={qr} alt="QR code to verify this certificate" className="h-14 w-14 sm:h-[72px] sm:w-[72px]" /> : <div className="h-14 w-14 rounded bg-slate-100 sm:h-[72px] sm:w-[72px]" aria-hidden />}
            <span className="mt-0.5 text-[8px] text-slate-500 sm:text-[10px]">Scan to verify</span>
          </div>
        </div>
      </div>
      {data.sample && <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center"><span className="-rotate-[25deg] text-6xl font-black tracking-widest text-slate-400/30 sm:text-8xl">SAMPLE</span></div>}
      {data.revoked && <div className="absolute inset-0 flex items-center justify-center bg-white/70"><span role="status" className="-rotate-12 rounded-md border-4 border-red-600 px-4 py-1 text-3xl font-black uppercase text-red-600 sm:text-5xl">Revoked</span></div>}
    </figure>
  );
}
