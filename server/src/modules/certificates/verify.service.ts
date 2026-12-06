import { CERTIFICATE_TYPE_LABELS, VERIFICATION_CODE_PATTERN } from '@campusx/shared';
import { Certificate } from '../../models';

export type VerificationResult =
  | { status: 'valid'; certificateNumber: string; type: string; typeLabel: string; title: string; recipientName: string; eventName: string; collegeName: string; issuedAt: Date }
  | { status: 'revoked'; certificateNumber: string; collegeName: string; revokedAt: Date | null; message: string }
  | { status: 'not_found' };

/**
 * Public certificate check. Looks up ONLY by the unguessable verification code (never by certificate number, name or id),
 * and returns the minimum needed to confirm validity:
 *  - valid:   what the printed certificate says (holder, event, college, date, number),
 *  - revoked: that it is no longer valid, with no holder name and no reason,
 *  - not_found: identical for malformed codes and unknown codes, so nothing can be probed.
 */
export async function verifyCertificate(rawCode: string): Promise<VerificationResult> {
  const code = (rawCode ?? '').trim();
  if (!VERIFICATION_CODE_PATTERN.test(code)) return { status: 'not_found' };
  const c = await Certificate.findOne({ verificationCode: code }).select('status certificateNumber type achievementTitle recipientName eventName collegeName issuedAt revokedAt').lean();
  if (!c) return { status: 'not_found' };
  if (c.status !== 'valid') {
    return { status: 'revoked', certificateNumber: c.certificateNumber, collegeName: c.collegeName, revokedAt: c.revokedAt ?? null, message: 'This certificate has been revoked and is no longer valid.' };
  }
  return { status: 'valid', certificateNumber: c.certificateNumber, type: c.type, typeLabel: CERTIFICATE_TYPE_LABELS[c.type] ?? c.type, title: c.achievementTitle, recipientName: c.recipientName, eventName: c.eventName, collegeName: c.collegeName, issuedAt: c.issuedAt };
}
