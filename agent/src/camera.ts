import { createServer, type Server, type Socket } from 'node:net';

/**
 * The phone as this PC's webcam. The phone sends JPEG pictures to the agent; the agent keeps the newest one and hands it
 * to the "Phone Deck Camera" (a Windows virtual camera, see camera/) through a named pipe that only the camera reads.
 * Nothing is recorded or saved.
 *
 * Phone to agent: a request body of frames, each a 4 byte big-endian length followed by that many JPEG bytes.
 * Agent to camera: each frame as a 4 byte little-endian length followed by the JPEG bytes. Length 0 means the phone stopped.
 */
export const CAMERA_PIPE = String.raw`\\.\pipe\PhoneDeckCamera`;
/** A picture is about 100 KB at 1280x720; a bigger one is not from the app. */
export const MAX_FRAME = 2_000_000;

const isJpeg = (b: Buffer): boolean => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

/** Cuts a byte stream into frames. Returns false when the stream is not frames, after which nothing more is accepted. */
export class FrameReader {
  private held: Buffer[] = [];
  private size = 0;
  private bad = false;
  private readonly onFrame: (jpeg: Buffer) => void;
  constructor(onFrame: (jpeg: Buffer) => void) { this.onFrame = onFrame; }

  push(chunk: Buffer): boolean {
    if (this.bad) return false;
    this.held.push(chunk);
    this.size += chunk.length;
    for (;;) {
      if (this.size < 4) return true;
      const all = this.held.length === 1 ? this.held[0]! : Buffer.concat(this.held);
      this.held = [all];
      const len = all.readUInt32BE(0);
      if (len === 0 || len > MAX_FRAME) { this.bad = true; this.held = []; this.size = 0; return false; }
      if (all.length < 4 + len) return true;
      const frame = all.subarray(4, 4 + len);
      if (!isJpeg(frame)) { this.bad = true; this.held = []; this.size = 0; return false; }
      this.onFrame(Buffer.from(frame));
      const rest = all.subarray(4 + len);
      this.held = rest.length ? [Buffer.from(rest)] : [];
      this.size = rest.length;
    }
  }
}

const wrap = (jpeg: Buffer): Buffer => {
  const head = Buffer.alloc(4);
  head.writeUInt32LE(jpeg.length, 0);
  return Buffer.concat([head, jpeg]);
};

/** One phone at a time is the camera. */
export class PhoneCameraHub {
  private readonly clients = new Set<Socket>();
  private server: Server | null = null;
  private latest: Buffer | null = null;
  private sending = false;
  private stoppedTimer: ReturnType<typeof setTimeout> | undefined;

  readonly pipe: string;
  constructor(pipe: string = CAMERA_PIPE) { this.pipe = pipe; }

  get busy(): boolean { return this.sending; }
  get readers(): number { return this.clients.size; }

  /** Opens the pipe the camera reads. Resolves false when it could not (another program holds the name). */
  listen(): Promise<boolean> {
    return new Promise((done) => {
      const server = createServer((socket) => {
        // the camera only reads; anything it sends is thrown away
        socket.on('data', () => {});
        socket.on('error', () => this.clients.delete(socket));
        socket.on('close', () => this.clients.delete(socket));
        this.clients.add(socket);
        if (this.latest) socket.write(wrap(this.latest));
      });
      server.once('error', () => done(false));
      server.listen(this.pipe, () => { this.server = server; done(true); });
    });
  }

  /** One new picture from the phone: kept as the latest and sent to every reader that is keeping up. */
  push(jpeg: Buffer): void {
    this.latest = jpeg;
    const out = wrap(jpeg);
    for (const c of this.clients) if (c.writableLength < 4 * MAX_FRAME) c.write(out);
  }

  /** null while another phone is sending. `close` tells the camera the phone stopped. */
  open(): { write: (chunk: Buffer) => boolean; close: () => void } | null {
    if (this.sending) return null;
    this.sending = true;
    if (this.stoppedTimer) clearTimeout(this.stoppedTimer);
    const reader = new FrameReader((jpeg) => this.push(jpeg));
    let open = true;
    return {
      write: (chunk) => (open ? reader.push(chunk) : false),
      close: () => {
        if (!open) return;
        open = false;
        this.sending = false;
        // the phone's next request follows within a moment; only a longer silence means it stopped
        this.stoppedTimer = setTimeout(() => {
          if (this.sending) return;
          this.latest = null;
          const zero = Buffer.alloc(4);
          for (const c of this.clients) c.write(zero);
        }, 4000);
        this.stoppedTimer.unref();
      },
    };
  }

  close(): Promise<void> {
    if (this.stoppedTimer) clearTimeout(this.stoppedTimer);
    for (const c of this.clients) c.destroy();
    this.clients.clear();
    return new Promise((done) => { if (this.server) this.server.close(() => done()); else done(); this.server = null; });
  }
}
