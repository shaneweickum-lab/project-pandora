/** Device-transfer helpers. All are capability-detected; nothing is assumed to exist. */
export interface TransferCaps { share: boolean; shareFiles: boolean; bluetooth: boolean; relay: boolean | null; secure: boolean }

export function detectCaps(): TransferCaps {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean; bluetooth?: unknown };
  let shareFiles = false;
  try { shareFiles = !!nav.canShare && nav.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }); } catch { shareFiles = false; }
  return { share: typeof nav.share === 'function', shareFiles, bluetooth: !!nav.bluetooth, relay: null, secure: window.isSecureContext };
}

export function downloadBlob(name: string, data: string | Blob, type = 'text/plain') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/**
 * Opens the operating system share sheet. On phones/tablets this is the path to AirDrop,
 * Nearby Share / Quick Share, Bluetooth and other local transports the OS offers. Browsers
 * cannot push files over Bluetooth by themselves (Web Bluetooth is GATT-only), so the OS
 * share sheet is the honest route.
 */
export async function shareFile(name: string, text: string, type: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const file = new File([text], name, { type });
  if (!nav.share || !nav.canShare || !nav.canShare({ files: [file] })) return 'unsupported';
  try { await nav.share({ files: [file], title: name }); return 'shared'; } catch (e) { return (e as Error).name === 'AbortError' ? 'cancelled' : 'unsupported'; }
}

export async function pingRelay(base = ''): Promise<boolean> {
  try { const r = await fetch(`${base}/api/ping`, { cache: 'no-store' }); return r.ok && (await r.json()).pandoraRelay === true; } catch { return false; }
}
export async function publishToRelay(name: string, text: string, base = ''): Promise<void> {
  const r = await fetch(`${base}/api/files/${encodeURIComponent(name)}`, { method: 'POST', body: text });
  if (!r.ok) throw new Error(`relay responded ${r.status}`);
}
export async function listRelay(base = ''): Promise<{ name: string; size: number }[]> {
  const r = await fetch(`${base}/api/files`, { cache: 'no-store' }); if (!r.ok) throw new Error('relay unavailable'); return r.json();
}
export async function fetchRelayFile(name: string, base = ''): Promise<string> {
  const r = await fetch(`${base}/api/files/${encodeURIComponent(name)}`); if (!r.ok) throw new Error('not found'); return r.text();
}
