// Desktop platform (P2.3.1): native SQLite in the Tauri shell. The Rust side owns the database file
// in the app data folder; every store transaction runs as one native transaction.
import { invoke } from '@tauri-apps/api/core';
import type { DesktopExtras, Platform, SaveListing, SqlDriver, SqlParam, SqlStatement } from '@gm/app-services';
import { desktopShell, windowRole } from '../../desktop/bridge/desktop-shell.ts';

// Blobs cross the IPC as base64 text: a JSON array of numbers costs about 4 bytes of text and a boxed number per
// byte, and a career's live world (tens of MB compressed) ran the web view out of memory that way.
const toB64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (t: string): Uint8Array => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const enc = (p: readonly SqlParam[] = []) => p.map((x) => (x instanceof Uint8Array ? { b64: toB64(x) } : x));
const isB64 = (v: unknown): v is { b64: string } => typeof v === 'object' && v !== null && typeof (v as { b64?: unknown }).b64 === 'string';
const dec = (rows: Record<string, unknown>[]) => {
  for (const r of rows) for (const k in r) { const v = r[k]; if (isB64(v)) r[k] = fromB64(v.b64); }
  return rows;
};

class NativeDriver implements SqlDriver {
  constructor(private readonly handle: number) {}
  exec(sql: string) { return invoke<void>('db_exec', { handle: this.handle, sql }); }
  transaction(statements: readonly SqlStatement[]) {
    return invoke<void>('db_transaction', { handle: this.handle, statements: statements.map((s) => ({ sql: s.sql, params: enc(s.params) })) });
  }
  async all<T>(sql: string, params: readonly SqlParam[] = []) { return dec(await invoke<Record<string, unknown>[]>('db_all', { handle: this.handle, sql, params: enc(params) })) as T[]; }
  close() { return invoke<void>('db_close', { handle: this.handle }); }
}

export const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export class DesktopPlatform implements Platform {
  readonly kind = 'desktop' as const;
  async openSave(name: string, create: boolean): Promise<SqlDriver> {
    return new NativeDriver(await invoke<number>('db_open', { name, create }));
  }
  async flushSave() { /* native SQLite writes the file on commit */ }
  listSaves() { return invoke<SaveListing[]>('saves_list'); }
  deleteSave(name: string) { return invoke<void>('saves_delete', { name }); }
  async exportSave(name: string) { return new Uint8Array(await invoke<number[]>('saves_read', { name })); }
  importSave(name: string, bytes: Uint8Array) { return invoke<void>('saves_write', { name, bytes: Array.from(bytes) }); }
  appVersion() { return 'desktop (Tauri)'; }
  readonly desktop: DesktopExtras = {
    copySave: desktopShell.copySave,
    exportSaveWithDialog: desktopShell.exportSaveWithDialog,
    importSaveWithDialog: desktopShell.importSaveWithDialog,
    poolSize: async () => (await desktopShell.info()).poolSize,
    openSecondWindow: desktopShell.openSecondWindow,
    windowRole,
  };
}
