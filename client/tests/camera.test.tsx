import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ onResult: null as null | ((r: { getText(): string } | undefined) => void), stop: vi.fn(), failWith: null as null | string, devices: [] as { deviceId: string; label: string }[] }));
vi.mock('@zxing/browser', () => {
  class BrowserQRCodeReader {
    async decodeFromConstraints(_c: unknown, _v: unknown, cb: typeof h.onResult) { if (h.failWith) throw Object.assign(new Error('x'), { name: h.failWith }); h.onResult = cb; return { stop: h.stop }; }
    async decodeFromVideoDevice(_id: string, _v: unknown, cb: typeof h.onResult) { if (h.failWith) throw Object.assign(new Error('x'), { name: h.failWith }); h.onResult = cb; return { stop: h.stop }; }
  }
  return { BrowserQRCodeReader, BrowserCodeReader: { listVideoInputDevices: async () => h.devices } };
});
import { CameraScanner } from '@/components/attendance/CameraScanner';

const setSecure = (v: boolean) => Object.defineProperty(window, 'isSecureContext', { value: v, configurable: true });
const setMedia = (v: unknown) => Object.defineProperty(navigator, 'mediaDevices', { value: v, configurable: true });

beforeEach(() => { h.onResult = null; h.failWith = null; h.devices = []; h.stop.mockClear(); setSecure(true); setMedia({ getUserMedia: vi.fn() }); });
afterEach(() => { setSecure(true); });

describe('CameraScanner', () => {
  it('starts off, starts on request, and stops cleanly', async () => {
    render(<CameraScanner onDecode={() => undefined} />);
    expect(screen.getByText(/camera is off/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    expect(await screen.findByRole('button', { name: /stop camera/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /stop camera/i }));
    expect(h.stop).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /start camera/i })).toBeInTheDocument();
  });

  it('passes a decoded code up once, and ignores the same code seen again within 2.5 s', async () => {
    const onDecode = vi.fn();
    render(<CameraScanner onDecode={onDecode} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    await screen.findByRole('button', { name: /stop camera/i });
    act(() => { h.onResult?.({ getText: () => 'cx1.abc' }); h.onResult?.({ getText: () => 'cx1.abc' }); });
    expect(onDecode).toHaveBeenCalledTimes(1);
    expect(onDecode).toHaveBeenCalledWith('cx1.abc');
    act(() => { h.onResult?.({ getText: () => 'cx1.other' }); });
    expect(onDecode).toHaveBeenCalledTimes(2);
  });

  it('does not forward codes while a previous scan is still being checked', async () => {
    const onDecode = vi.fn();
    const { rerender } = render(<CameraScanner onDecode={onDecode} busy />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    await screen.findByRole('button', { name: /stop camera/i });
    act(() => { h.onResult?.({ getText: () => 'cx1.abc' }); });
    expect(onDecode).not.toHaveBeenCalled();
    rerender(<CameraScanner onDecode={onDecode} busy={false} />);
    act(() => { h.onResult?.({ getText: () => 'cx1.abc' }); });
    expect(onDecode).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['NotAllowedError', /permission was denied/i],
    ['NotFoundError', /no camera found/i],
    ['NotReadableError', /camera is in use/i],
    ['SomethingElse', /could not start the camera/i],
  ])('explains a %s failure', async (name, text) => {
    h.failWith = name;
    render(<CameraScanner onDecode={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start camera/i })).toBeInTheDocument(); // can retry
  });

  it('explains the HTTPS requirement instead of failing silently on an insecure origin', async () => {
    setSecure(false);
    render(<CameraScanner onDecode={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    expect(await screen.findByText(/needs a secure connection/i)).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/ pages or on localhost/i)).toBeInTheDocument();
  });

  it('reports an unsupported browser', async () => {
    setMedia(undefined);
    render(<CameraScanner onDecode={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    expect(await screen.findByText(/not supported here/i)).toBeInTheDocument();
  });

  it('offers a camera picker (front/rear) only when several cameras exist, and restarts on selection', async () => {
    h.devices = [{ deviceId: 'rear', label: 'Back camera' }, { deviceId: 'front', label: 'Front camera' }];
    render(<CameraScanner onDecode={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    const picker = await screen.findByLabelText('Camera');
    expect(screen.getByRole('button', { name: /switch camera/i })).toBeInTheDocument();
    await userEvent.selectOptions(picker, 'front');
    await waitFor(() => expect(h.stop).toHaveBeenCalled()); // previous stream released before the new one starts
    expect(picker).toHaveValue('front');
  });

  it('releases the camera when the component unmounts', async () => {
    const { unmount } = render(<CameraScanner onDecode={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /start camera/i }));
    await screen.findByRole('button', { name: /stop camera/i });
    unmount();
    expect(h.stop).toHaveBeenCalled();
  });
});
