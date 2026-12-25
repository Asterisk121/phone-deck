import { readFile, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { HttpError } from './http.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

const PANEL_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data: blob:; font-src 'self'; manifest-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"; // framed only by its own Settings page (the live preview)

export function panelFiles(dir?: string) {
  const panelRoot = dir ? resolve(dir) : null;

  /** Serves one file from the panel folder. Allowlisted extensions only; no dotfiles; no escaping the root. */
  return async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (!panelRoot) throw new HttpError(404, 'not found');
    let rel: string;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'bad path');
    }
    if (rel.includes('\0') || rel.includes('\\')) throw new HttpError(400, 'bad path');
    if (rel === '/') rel = '/index.html';
    if (rel.split('/').some((seg) => seg.startsWith('.'))) throw new HttpError(404, 'not found');
    const type = MIME[extname(rel).toLowerCase()];
    if (!type) throw new HttpError(404, 'not found');
    let data: Buffer;
    try {
      const full = await realpath(resolve(panelRoot, '.' + rel)); // follows symlinks
      const root = await realpath(panelRoot);
      if (!full.startsWith(root + sep)) throw new HttpError(404, 'not found');
      data = await readFile(full);
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(404, 'not found');
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Security-Policy': PANEL_CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  };
}
