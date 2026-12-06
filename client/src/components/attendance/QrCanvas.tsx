import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

/** Renders the pass token as a QR code entirely in the browser (the token never goes to a third-party QR service). */
export function QrCanvas({ value, size = 260, canvasRef, label }: { value: string; size?: number; canvasRef?: React.RefObject<HTMLCanvasElement>; label: string }) {
  const own = useRef<HTMLCanvasElement>(null);
  const ref = canvasRef ?? own;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    setFailed(false);
    QRCode.toCanvas(ref.current, value, { width: size, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#101828', light: '#ffffff' } }).catch(() => setFailed(true));
  }, [value, size, ref]);
  if (failed) return <p role="alert" className="text-sm text-destructive">Could not draw the QR code.</p>;
  return <canvas ref={ref} role="img" aria-label={label} className="h-auto max-w-full rounded-lg" style={{ width: size, height: size }} />;
}
