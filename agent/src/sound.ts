import { spawn } from 'node:child_process';
import { join } from 'node:path';

/**
 * The PC's sound on the phone's speaker. Windows' loopback capture hands over whatever the default output is playing,
 * so no driver is needed. One capture runs while anyone listens and stops with the last listener. Nothing is recorded.
 */
export const RATE = 48000;
export const CHANNELS = 2;

// 16-bit stereo PCM to stdout; Windows converts from whatever the output really uses
const CAPTURE = String.raw`
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Threading; using System.Runtime.InteropServices;
public static class PdSound {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnumerator {
    void EnumAudioEndpoints(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice {
    [PreserveSig] int Activate(ref Guid iid, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IClient {
    [PreserveSig] int Initialize(int mode, uint flags, long duration, long period, IntPtr format, IntPtr session);
    void GetBufferSize(); void GetStreamLatency(); void GetCurrentPadding(); void IsFormatSupported(); void GetMixFormat(); void GetDevicePeriod();
    [PreserveSig] int Start(); void Stop(); void Reset(); void SetEventHandle();
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICapture {
    [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong position, out ulong time);
    [PreserveSig] int ReleaseBuffer(uint frames); [PreserveSig] int GetNextPacketSize(out uint frames); }
  static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
  public static void Run(int rate, int channels) {
    IDevice device; object o;
    Check(((IEnumerator)new Enumerator()).GetDefaultAudioEndpoint(0, 0, out device));
    var iid = typeof(IClient).GUID; Check(device.Activate(ref iid, 23, IntPtr.Zero, out o)); var client = (IClient)o;
    int block = channels * 2;
    var format = Marshal.AllocHGlobal(18);
    Marshal.WriteInt16(format, 0, 1); Marshal.WriteInt16(format, 2, (short)channels); Marshal.WriteInt32(format, 4, rate);
    Marshal.WriteInt32(format, 8, rate * block); Marshal.WriteInt16(format, 12, (short)block); Marshal.WriteInt16(format, 14, 16); Marshal.WriteInt16(format, 16, 0);
    // loopback, and let Windows convert to the format asked for
    Check(client.Initialize(0, 0x00020000u | 0x80000000u | 0x08000000u, 2000000, 0, format, IntPtr.Zero));
    var cid = typeof(ICapture).GUID; Check(client.GetService(ref cid, out o)); var capture = (ICapture)o;
    Check(client.Start());
    var output = Console.OpenStandardOutput(); var buffer = new byte[0];
    for (;;) {
      Thread.Sleep(10);
      uint next; Check(capture.GetNextPacketSize(out next));
      while (next > 0) {
        IntPtr data; uint frames, flags; ulong a, b; Check(capture.GetBuffer(out data, out frames, out flags, out a, out b));
        int size = (int)frames * block;
        if (buffer.Length < size) buffer = new byte[size];
        if ((flags & 2) != 0) Array.Clear(buffer, 0, size); else Marshal.Copy(data, buffer, 0, size);
        Check(capture.ReleaseBuffer(frames));
        output.Write(buffer, 0, size); output.Flush();
        Check(capture.GetNextPacketSize(out next));
      }
    }
  }
}
'@
[PdSound]::Run(48000, 2)
`;

export interface SoundProc {
  onData(cb: (chunk: Buffer) => void): void;
  onExit(cb: () => void): void;
  kill(): void;
}

export const realSoundProc = (): SoundProc => {
  const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(CAPTURE, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let exited = false;
  const cbs: (() => void)[] = [];
  const done = () => { if (exited) return; exited = true; cbs.forEach((f) => f()); };
  child.on('close', done);
  child.on('error', done);
  return {
    onData: (cb) => { child.stdout?.on('data', cb); },
    onExit: (cb) => { cbs.push(cb); if (exited) cb(); },
    kill: () => { try { child.kill(); } catch { /* already gone */ } },
  };
};

export interface Listener { data: (chunk: Buffer) => void; end: () => void }

export class SoundHub {
  private proc: SoundProc | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly spawnFn: () => SoundProc;

  constructor(spawnFn: () => SoundProc = realSoundProc) { this.spawnFn = spawnFn; }

  get active(): boolean { return this.proc !== null; }

  /** Returns how to stop listening. Chunks are cut at whole samples, so a late joiner is not off by a byte. */
  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    if (!this.proc) this.start();
    return () => {
      this.listeners.delete(l);
      if (!this.listeners.size) this.stop();
    };
  }

  private start(): void {
    const proc = this.proc = this.spawnFn();
    let rest = Buffer.alloc(0);
    proc.onData((chunk) => {
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const whole = all.length - (all.length % (CHANNELS * 2));
      rest = all.subarray(whole);
      if (whole) for (const l of this.listeners) l.data(all.subarray(0, whole));
    });
    proc.onExit(() => {
      if (this.proc !== proc) return;
      this.proc = null;
      const gone = [...this.listeners];
      this.listeners.clear();
      for (const l of gone) l.end();
    });
  }

  private stop(): void {
    const p = this.proc;
    this.proc = null;
    p?.kill();
  }

  close(): void { this.listeners.clear(); this.stop(); }
}
