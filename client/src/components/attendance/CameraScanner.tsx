import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserQRCodeReader, type IScannerControls } from '@zxing/browser';
import { Camera, CameraOff, FlipHorizontal2, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type Status = 'idle' | 'starting' | 'running' | 'denied' | 'no-camera' | 'busy' | 'insecure' | 'unsupported' | 'error';

const PROBLEMS: Partial<Record<Status, { title: string; body: string }>> = {
  denied: { title: 'Camera permission was denied', body: 'Allow camera access for this site in your browser’s address-bar settings, then press Start camera again. You can use manual lookup in the meantime.' },
  'no-camera': { title: 'No camera found', body: 'Connect a camera or use manual lookup below.' },
  busy: { title: 'The camera is in use', body: 'Another app or tab is using the camera. Close it and try again.' },
  insecure: { title: 'Camera needs a secure connection', body: 'Browsers only allow camera access on https:// pages or on localhost. Open CampusX over HTTPS (see the setup guide) or use manual lookup.' },
  unsupported: { title: 'Camera is not supported here', body: 'This browser cannot access the camera. Try the latest Chrome, Edge, Safari or Firefox, or use manual lookup.' },
  error: { title: 'Could not start the camera', body: 'Try again, or pick a different camera.' },
};

/** Camera-based QR reader. Start/stop, camera picker (front/rear), clear permission handling. Decoded text is passed up once per 2.5 s per code. */
export function CameraScanner({ onDecode, busy, className }: { onDecode: (text: string) => void; busy?: boolean; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const last = useRef({ text: '', at: 0 });
  const handler = useRef(onDecode);
  const paused = useRef(false);
  handler.current = onDecode;
  paused.current = !!busy;
  const [status, setStatus] = useState<Status>('idle');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');

  const stop = useCallback(() => {
    controls.current?.stop();
    controls.current = null;
    if (video.current) video.current.srcObject = null;
    setStatus('idle');
  }, []);

  const start = useCallback(async (id?: string) => {
    controls.current?.stop();
    controls.current = null;
    if (!window.isSecureContext) return setStatus('insecure');
    if (!navigator.mediaDevices?.getUserMedia) return setStatus('unsupported');
    if (!video.current) return;
    setStatus('starting');
    try {
      const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 500 });
      const onResult = (result: { getText(): string } | undefined) => {
        if (!result || paused.current) return;
        const text = result.getText(); const now = Date.now();
        if (text === last.current.text && now - last.current.at < 2500) return;
        last.current = { text, at: now };
        handler.current(text);
      };
      controls.current = id
        ? await reader.decodeFromVideoDevice(id, video.current, onResult)
        : await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video.current, onResult);
      setStatus('running');
      const list = await BrowserCodeReader.listVideoInputDevices().catch(() => []);
      setDevices(list);
      const active = (video.current.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId;
      if (active) setDeviceId(active);
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-camera' : name === 'NotReadableError' ? 'busy' : 'error');
    }
  }, []);

  useEffect(() => () => { controls.current?.stop(); }, []);
  // Release the camera when the tab is hidden; the operator restarts it explicitly.
  useEffect(() => {
    const onHide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [stop]);

  const running = status === 'running' || status === 'starting';
  const problem = PROBLEMS[status];
  const flip = () => {
    if (devices.length < 2) return;
    const i = devices.findIndex((d) => d.deviceId === deviceId);
    const next = devices[(i + 1) % devices.length]!;
    setDeviceId(next.deviceId); void start(next.deviceId);
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-navy sm:aspect-video" data-testid="camera-view">
        <video ref={video} muted playsInline className={cn('h-full w-full object-cover', !running && 'invisible')} aria-label="Camera preview" />
        {status === 'running' && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-2/3 max-h-64 w-2/3 max-w-64 rounded-2xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(16,24,40,0.45)]" />
          </div>
        )}
        {status === 'starting' && <div className="absolute inset-0 flex items-center justify-center text-white"><Loader2 className="h-8 w-8 animate-spin" aria-label="Starting camera" /></div>}
        {status === 'idle' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-200">
            <Camera className="h-10 w-10" aria-hidden />
            <p className="text-sm">The camera is off. Start it to scan passes.</p>
          </div>
        )}
        {problem && (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-100">
            {status === 'insecure' || status === 'denied' ? <ShieldAlert className="h-9 w-9 text-amber-300" aria-hidden /> : <CameraOff className="h-9 w-9 text-amber-300" aria-hidden />}
            <p className="font-medium">{problem.title}</p>
            <p className="max-w-md text-sm text-slate-300">{problem.body}</p>
          </div>
        )}
        {busy && status === 'running' && <div className="absolute inset-x-0 bottom-0 bg-navy/70 py-1.5 text-center text-xs text-white">Checking pass…</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {running ? <Button variant="outline" onClick={stop}><CameraOff className="h-4 w-4" /> Stop camera</Button> : <Button onClick={() => start(deviceId || undefined)}><Camera className="h-4 w-4" /> Start camera</Button>}
        {devices.length > 1 && (
          <>
            <Button variant="outline" size="icon" onClick={flip} aria-label="Switch camera" title="Switch camera"><FlipHorizontal2 className="h-4 w-4" /></Button>
            <Select aria-label="Camera" className="h-10 min-w-0 flex-1 sm:max-w-xs" value={deviceId} onChange={(e) => { setDeviceId(e.target.value); void start(e.target.value); }}>
              {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </Select>
          </>
        )}
      </div>
    </div>
  );
}
