import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MessageAttachment } from '../src/models';
import { purgeOrphanedUploads } from '../src/modules/chat/attachments.service';
import { chatStorage } from '../src/modules/chat/chat.storage';
import { API, DELETE, GET, POST, PNG, app, bearer, chatWorld, openDm, send, upload } from './chat.helpers';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('1 0 obj <<>> endobj\n%%EOF')]);
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('....[Content_Types].xml....word/document.xml....')]);
const download = (token: string, id: string, inline = false) => request(app).get(`${API}/chat/attachments/${id}${inline ? '?inline=1' : ''}`).set(bearer(token)).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });

async function dm() {
  const w = await chatWorld();
  const c = await openDm(w.a.t.student, w.s2.user.id);
  return { ...w, c };
}

describe('upload validation (by content, not by name or declared type)', () => {
  it('accepts a real PNG and hides storage internals', async () => {
    const { a, c } = await dm();
    const r = await upload(a.t.student, c, 'photo.png', PNG);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ originalName: 'photo.png', mimeType: 'image/png', kind: 'image', size: PNG.length, status: 'pending' });
    expect(JSON.stringify(r.body)).not.toMatch(/storageKey|sha256/);
  });

  it('accepts PDF, DOCX and plain text; rejects executables, scripts, SVG, HTML and mismatches', async () => {
    const { a, c } = await dm();
    expect((await upload(a.t.student, c, 'notes.pdf', PDF)).status).toBe(201);
    expect((await upload(a.t.student, c, 'plan.docx', DOCX)).status).toBe(201);
    expect((await upload(a.t.student, c, 'readme.txt', Buffer.from('plain text é'))).status).toBe(201);
    const bad: [string, Buffer][] = [
      ['virus.exe', Buffer.from('MZ\x90\x00\x03\x00\x00\x00')],
      ['evil.png', Buffer.from('MZ\x90\x00\x03')],                          // an executable pretending to be an image
      ['logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
      ['page.html', Buffer.from('<html><script>alert(1)</script></html>')],
      ['page.png', Buffer.from('<html><script>alert(1)</script></html>')],   // HTML pretending to be an image
      ['picture.pdf', PNG],                                                  // real PNG with a PDF extension
      ['doc.docx', PDF],                                                     // extension contradicts content
      ['data.txt', Buffer.from([0x68, 0x00, 0x69, 0x00, 0xff])],             // binary data posing as text
      ['archive.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])],
      ['fake.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02])],      // a zip without Word parts
    ];
    for (const [name, data] of bad) {
      const r = await upload(a.t.student, c, name, data);
      expect(r.status, name).toBe(415);
      expect(r.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    }
    expect((await upload(a.t.student, c, 'noextension', PNG)).status).toBe(400);
    expect((await upload(a.t.student, c, 'empty.png', Buffer.alloc(0))).status).toBe(400);
  });

  it('enforces size limits per type (5 MB images, 10 MB documents)', async () => {
    const { a, c } = await dm();
    const bigImage = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const r1 = await upload(a.t.student, c, 'huge.png', bigImage);
    expect(r1.status).toBe(413);
    expect(r1.body.error.code).toBe('FILE_TOO_LARGE');
    const bigPdf = Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)]);
    expect((await upload(a.t.student, c, 'huge.pdf', bigPdf)).status).toBe(413);
    const okPdf = Buffer.concat([PDF, Buffer.alloc(6 * 1024 * 1024)]); // fine for a document, would be too big for an image
    expect((await upload(a.t.student, c, 'ok.pdf', okPdf)).status).toBe(201);
  });

  it('sanitises hostile file names and never uses them as paths', async () => {
    const { a, c } = await dm();
    const r = await upload(a.t.student, c, '../../etc/pass"wd<script>.png', PNG);
    expect(r.status).toBe(201);
    expect(r.body.data.originalName).not.toMatch(/[\\/"<>]/);
    expect(r.body.data.originalName.endsWith('.png')).toBe(true);
    const doc = (await MessageAttachment.findById(r.body.data.id))!;
    expect(doc.storageKey).toMatch(/^[a-f0-9]{48}$/);
  });

  it('only people who can post may upload, and outsiders get 404', async () => {
    const { a, b, s3, c } = await dm();
    expect((await upload(s3.token, c, 'x.png', PNG)).status).toBe(404);
    expect((await upload(b.t.student, c, 'x.png', PNG)).status).toBe(404);
    const ann = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'News', channelKind: 'announcement' })).body.data.id;
    expect((await upload(a.t.student, ann, 'x.png', PNG)).status).toBe(403); // announcement-only
    expect((await upload(a.t.admin, ann, 'x.png', PNG)).status).toBe(201);
    expect((await request(app).post(`${API}/chat/conversations/${c}/attachments`).set('X-File-Name', 'a.png').send(PNG)).status).toBe(401);
  });
});

describe('attaching, previewing and downloading', () => {
  it('sends a message with attachments; members can preview images inline and download documents', async () => {
    const { a, s2, c } = await dm();
    const img = (await upload(a.t.student, c, 'diagram.png', PNG)).body.data;
    const pdf = (await upload(a.t.student, c, 'brief.pdf', PDF)).body.data;
    const m = await send(a.t.student, c, 'see attached', { attachmentIds: [img.id, pdf.id] });
    expect(m.status).toBe(201);
    expect(m.body.data.attachments).toEqual([expect.objectContaining({ id: img.id, name: 'diagram.png', kind: 'image' }), expect.objectContaining({ id: pdf.id, kind: 'document' })]);
    const listed = (await GET(s2.token, `/chat/conversations/${c}/messages`)).body.data[0];
    expect(listed.attachments).toHaveLength(2);

    const inline = await download(s2.token, img.id, true);
    expect(inline.status).toBe(200);
    expect(Buffer.compare(inline.body, PNG)).toBe(0);
    expect(inline.headers['content-disposition']).toMatch(/^inline/);
    expect(inline.headers['x-content-type-options']).toBe('nosniff');
    expect(inline.headers['content-security-policy']).toContain('sandbox');
    const doc = await download(s2.token, pdf.id, true); // ?inline is ignored for documents
    expect(doc.headers['content-disposition']).toMatch(/^attachment; filename="brief.pdf"/);
    expect(Buffer.compare(doc.body, PDF)).toBe(0);
  });

  it('allows an attachment-only message', async () => {
    const { a, c } = await dm();
    const img = (await upload(a.t.student, c, 'only.png', PNG)).body.data;
    const m = await POST(a.t.student, `/chat/conversations/${c}/messages`, { attachmentIds: [img.id] });
    expect(m.status).toBe(201);
    expect(m.body.data.body).toBe('');
  });

  it('keeps files private: outsiders, other colleges and non-members cannot download', async () => {
    const { a, b, s3, c } = await dm();
    const img = (await upload(a.t.student, c, 'private.png', PNG)).body.data;
    await send(a.t.student, c, 'here', { attachmentIds: [img.id] });
    for (const t of [s3.token, b.t.student, b.t.admin, a.t.admin]) expect((await download(t, img.id)).status).toBe(404);
    expect((await request(app).get(`${API}/chat/attachments/${img.id}`)).status).toBe(401);
  });

  it('pending uploads are visible to their uploader only, and cannot be borrowed by someone else', async () => {
    const { a, s2, c } = await dm();
    const img = (await upload(a.t.student, c, 'draft.png', PNG)).body.data;
    expect((await download(s2.token, img.id)).status).toBe(404);
    expect((await download(a.t.student, img.id)).status).toBe(200);
    expect((await send(s2.token, c, 'stolen', { attachmentIds: [img.id] })).status).toBe(400);
  });

  it('refuses to reuse an attachment, attach to another conversation, or exceed five files', async () => {
    const { a, s2, s3, c } = await dm();
    const img = (await upload(a.t.student, c, 'once.png', PNG)).body.data;
    expect((await send(a.t.student, c, 'first', { attachmentIds: [img.id] })).status).toBe(201);
    expect((await send(a.t.student, c, 'again', { attachmentIds: [img.id] })).status).toBe(400);
    const other = await openDm(a.t.student, s3.user.id);
    const img2 = (await upload(a.t.student, c, 'bound.png', PNG)).body.data;
    expect((await send(a.t.student, other, 'wrong chat', { attachmentIds: [img2.id] })).status).toBe(400);
    const six = await Promise.all(Array.from({ length: 6 }, (_, i) => upload(a.t.student, c, `f${i}.png`, PNG)));
    expect((await send(a.t.student, c, 'too many', { attachmentIds: six.map((r) => r.body.data.id) })).status).toBe(400);
    void s2;
  });

  it('deleting the message removes the file from disk and from every download route', async () => {
    const { a, s2, c } = await dm();
    const img = (await upload(a.t.student, c, 'gone.png', PNG)).body.data;
    const m = (await send(a.t.student, c, 'bye', { attachmentIds: [img.id] })).body.data;
    const key = (await MessageAttachment.findById(img.id))!.storageKey;
    expect(await chatStorage.exists(key)).toBe(true);
    await DELETE(a.t.student, `/chat/messages/${m.id}`);
    expect(await chatStorage.exists(key)).toBe(false);
    expect((await download(s2.token, img.id)).status).toBe(404);
  });

  it('purges abandoned uploads after 24 hours but keeps attached files', async () => {
    const { a, c } = await dm();
    const abandoned = (await upload(a.t.student, c, 'abandoned.png', PNG)).body.data;
    const kept = (await upload(a.t.student, c, 'kept.png', PNG)).body.data;
    await send(a.t.student, c, 'keep', { attachmentIds: [kept.id] });
    await MessageAttachment.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await purgeOrphanedUploads()).toBeGreaterThanOrEqual(1);
    expect(await MessageAttachment.findById(abandoned.id)).toBeNull();
    expect(await MessageAttachment.findById(kept.id)).not.toBeNull();
  });

  it('stores files outside any web-served directory', () => {
    expect(path.resolve(process.cwd(), '.test-uploads/chat').includes('public')).toBe(false);
    expect(fs.existsSync(path.resolve(process.cwd(), '.test-uploads/chat'))).toBe(true);
  });
});
