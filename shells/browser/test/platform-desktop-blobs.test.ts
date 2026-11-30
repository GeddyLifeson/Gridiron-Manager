// Blobs over the desktop shell's IPC: they cross as base64 text, not as JSON arrays of numbers. A career's
// live world is tens of MB compressed; as a number array it ran the web view out of memory on the first save
// write, so the save never held its world and every load replayed the past. Blobs read back are Uint8Array.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: { cmd: string; args: unknown }[] = [];
let reply: unknown = null;
vi.mock('@tauri-apps/api/core', () => ({ invoke: async (cmd: string, args: unknown) => { calls.push({ cmd, args }); return reply; } }));

const { DesktopPlatform } = await import('../src/platform-desktop.ts');

describe('desktop driver blobs', () => {
  beforeEach(() => { calls.length = 0; reply = 7; });

  it('sends a blob as base64, about 4/3 of its size, not a number array', async () => {
    const d = await new DesktopPlatform().openSave('s', false);
    const blob = new Uint8Array(1 << 20).map((_, i) => (i * 31) & 255);
    await d.transaction([{ sql: 'INSERT INTO t VALUES (?)', params: [blob] }]);
    const sent = JSON.stringify(calls.at(-1)!.args);
    expect(sent.length).toBeLessThan(blob.length * 1.4);
    const p = (calls.at(-1)!.args as { statements: { params: { b64: string }[] }[] }).statements[0]!.params[0]!;
    expect(Uint8Array.from(atob(p.b64), (c) => c.charCodeAt(0))).toEqual(blob);
  });

  it('reads a base64 blob back as a Uint8Array and leaves other values alone', async () => {
    const d = await new DesktopPlatform().openSave('s', false);
    reply = [{ part: 'a', n: 3, blob: { b64: btoa('\x00\x01\xff') } }];
    const rows = await d.all<{ part: string; n: number; blob: Uint8Array }>('SELECT 1');
    expect(rows[0]!.blob).toBeInstanceOf(Uint8Array);
    expect([...rows[0]!.blob]).toEqual([0, 1, 255]);
    expect(rows[0]!.part).toBe('a');
    expect(rows[0]!.n).toBe(3);
  });
});
