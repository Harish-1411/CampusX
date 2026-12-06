import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { CERTIFICATE_TYPE_LABELS, DEFAULT_ACCENT_COLOR } from '@campusx/shared';
import { env } from '../../config/env';

/** Everything printed on a certificate. Built from the stored snapshot, so a PDF is always faithful to what was issued. */
export interface CertificateRenderData {
  title: string;
  type: string;
  recipientName: string;
  collegeName: string;
  eventName: string;
  bodyText: string;
  footerText?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  accentColor?: string | null;
  certificateNumber: string;
  verificationCode: string;
  issuedAt: Date;
  /** Preview from the template editor: watermarked and carrying a code that does not exist. */
  sample?: boolean;
}

export const verifyUrlFor = (code: string) => `${env.APP_URL.replace(/\/+$/, '')}/verify/${code}`;

/** The built-in PDF fonts only cover Latin-1 / WinAnsi. Anything else is replaced so the document never contains broken glyphs. */
export function pdfSafe(text: string): string {
  return text.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u20ac]/g, '?').replace(/\s+/g, ' ').trim();
}

const hex = (c?: string | null) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : DEFAULT_ACCENT_COLOR);

export async function renderCertificatePdf(d: CertificateRenderData): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', layout: 'landscape', margin: 0,
    // A fixed creation date keeps the bytes (and so the checksum) stable for the same certificate.
    info: { Title: `${pdfSafe(d.title)} - ${pdfSafe(d.recipientName)}`, Author: pdfSafe(d.collegeName), Subject: `Certificate ${d.certificateNumber}`, Producer: 'CampusX', CreationDate: d.issuedAt },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  const W = doc.page.width, H = doc.page.height;
  const accent = hex(d.accentColor);
  const center = (text: string, y: number, o: { size: number; font?: string; color?: string; width?: number }) => {
    const width = o.width ?? W - 160;
    doc.font(o.font ?? 'Helvetica').fontSize(o.size).fillColor(o.color ?? '#0f172a').text(text, (W - width) / 2, y, { width, align: 'center' });
  };

  // Frame
  doc.lineWidth(4).strokeColor(accent).rect(22, 22, W - 44, H - 44).stroke();
  doc.lineWidth(0.8).strokeColor(accent).rect(32, 32, W - 64, H - 64).stroke();

  center(pdfSafe(d.collegeName).toUpperCase(), 62, { size: 13, font: 'Helvetica-Bold', color: '#475569' });
  center(pdfSafe(d.title), 92, { size: 34, font: 'Helvetica-Bold', color: accent });
  center('This is to certify that', 150, { size: 14, font: 'Helvetica-Oblique', color: '#475569' });

  // The name is shrunk until it fits on one line, so long names never overflow the frame.
  const name = pdfSafe(d.recipientName);
  let size = 34;
  doc.font('Helvetica-Bold');
  while (size > 16 && doc.fontSize(size).widthOfString(name) > W - 200) size -= 1;
  center(name, 180, { size, font: 'Helvetica-Bold' });
  doc.lineWidth(0.8).strokeColor('#94a3b8').moveTo(W / 2 - 200, 180 + size + 10).lineTo(W / 2 + 200, 180 + size + 10).stroke();

  center(pdfSafe(d.bodyText), 245, { size: 15, color: '#1e293b', width: W - 260 });
  center(`Issued on ${d.issuedAt.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' })}  \u2022  ${CERTIFICATE_TYPE_LABELS[d.type] ?? d.type}`, 318, { size: 11, color: '#64748b' });

  // Signature
  const sigY = H - 150;
  doc.lineWidth(0.8).strokeColor('#475569').moveTo(80, sigY).lineTo(260, sigY).stroke();
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(pdfSafe(d.signatoryName ?? 'Authorised signatory'), 80, sigY + 6, { width: 200 });
  if (d.signatoryTitle) doc.font('Helvetica').fontSize(10).fillColor('#475569').text(pdfSafe(d.signatoryTitle), 80, sigY + 22, { width: 200 });
  doc.font('Helvetica').fontSize(10).fillColor('#475569').text(pdfSafe(d.collegeName), 80, sigY + (d.signatoryTitle ? 36 : 22), { width: 220 });

  // Verification block: certificate number, URL and a vector QR code
  const url = verifyUrlFor(d.verificationCode);
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, box = 92, cell = box / n, qx = W - 80 - box, qy = H - 80 - box - 24;
  doc.rect(qx - 6, qy - 6, box + 12, box + 12).fillColor('#ffffff').fill();
  doc.fillColor('#000000');
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) doc.rect(qx + c * cell, qy + r * cell, cell + 0.2, cell + 0.2).fill();
  doc.font('Helvetica').fontSize(8).fillColor('#475569').text('Scan to verify', qx - 20, qy + box + 8, { width: box + 40, align: 'center' });

  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text(`Certificate No. ${d.certificateNumber}`, 300, H - 118, { width: W - 560, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor('#475569').text(`Verify at ${url}`, 300, H - 102, { width: W - 560, align: 'center' });
  if (d.footerText) doc.font('Helvetica-Oblique').fontSize(9).fillColor('#64748b').text(pdfSafe(d.footerText), 80, H - 62, { width: W - 160, align: 'center' });

  if (d.sample) {
    doc.save().rotate(-25, { origin: [W / 2, H / 2] }).font('Helvetica-Bold').fontSize(90).fillColor('#94a3b8').fillOpacity(0.22)
      .text('SAMPLE', 0, H / 2 - 50, { width: W, align: 'center' }).restore();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#b91c1c').text('SAMPLE - NOT A VALID CERTIFICATE', 0, 44, { width: W, align: 'center' });
  }

  doc.end();
  return done;
}

export const sha256Hex = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');
