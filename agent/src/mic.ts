import { spawn } from 'node:child_process';
import { join } from 'node:path';

/**
 * The phone as this PC's microphone. Windows has no way to make a microphone without a driver, so the phone's sound is
 * played into VB-CABLE (the owner installs it from its maker); apps then pick "CABLE Output" as their microphone.
 * Nothing is recorded.
 */
export const MIC_RATE = 48000;
export const CABLE = 'CABLE Input';

// 16-bit mono PCM from stdin into the render device whose name contains NAME. Exit 2: there is no such device.
const PLAY = (name: string, run: boolean) => String.raw`
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices;
public static class PdMic {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int flow, int state, out ICollection all); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICollection {
    [PreserveSig] int GetCount(out int count); [PreserveSig] int Item(int i, out IDevice device); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice {
    [PreserveSig] int Activate(ref Guid iid, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    [PreserveSig] int OpenPropertyStore(int access, out IStore store); }
  [StructLayout(LayoutKind.Sequential)] struct Key { public Guid f; public int p; }
  [StructLayout(LayoutKind.Explicit, Size = 24)] struct Var { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; }
  [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IStore {
    [PreserveSig] int GetCount(out int c); [PreserveSig] int GetAt(int i, out Key k); [PreserveSig] int GetValue(ref Key k, out Var v); }
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IClient {
    [PreserveSig] int Initialize(int mode, uint flags, long duration, long period, IntPtr format, IntPtr session);
    [PreserveSig] int GetBufferSize(out uint frames); void GetStreamLatency(); [PreserveSig] int GetCurrentPadding(out uint frames);
    void IsFormatSupported(); void GetMixFormat(); void GetDevicePeriod();
    [PreserveSig] int Start(); void Stop(); void Reset(); void SetEventHandle();
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IRender {
    [PreserveSig] int GetBuffer(uint frames, out IntPtr data); [PreserveSig] int ReleaseBuffer(uint frames, uint flags); }
  static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
  static IDevice Find(string name) {
    ICollection all; Check(((IEnumerator)new Enumerator()).EnumAudioEndpoints(0, 1, out all)); int n; Check(all.GetCount(out n));
    for (int i = 0; i < n; i++) {
      IDevice d; IStore s; Var v; var k = new Key { f = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), p = 14 };
      Check(all.Item(i, out d)); Check(d.OpenPropertyStore(0, out s)); Check(s.GetValue(ref k, out v));
      var label = Marshal.PtrToStringUni(v.p);
      if (label != null && label.IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0) return d;
    }
    return null;
  }
  public static int Run(string name, int rate, bool play) {
    var device = Find(name);
    if (device == null) return 2;
    if (!play) return 0;
    object o; var iid = typeof(IClient).GUID; Check(device.Activate(ref iid, 23, IntPtr.Zero, out o)); var client = (IClient)o;
    var format = Marshal.AllocHGlobal(18);
    Marshal.WriteInt16(format, 0, 1); Marshal.WriteInt16(format, 2, 1); Marshal.WriteInt32(format, 4, rate);
    Marshal.WriteInt32(format, 8, rate * 2); Marshal.WriteInt16(format, 12, 2); Marshal.WriteInt16(format, 14, 16); Marshal.WriteInt16(format, 16, 0);
    // shared mode; Windows converts to whatever the device uses. 300 ms of room: more than that is dropped, not queued
    Check(client.Initialize(0, 0x80000000u | 0x08000000u, 3000000, 0, format, IntPtr.Zero));
    var rid = typeof(IRender).GUID; Check(client.GetService(ref rid, out o)); var render = (IRender)o;
    uint size; Check(client.GetBufferSize(out size));
    var input = Console.OpenStandardInput(); var buffer = new byte[9600]; int held = 0; bool started = false;
    var silence = new byte[rate / 1000 * 60 * 2];
    Action<byte[], int> write = (data, frames) => {
      uint queued; Check(client.GetCurrentPadding(out queued));
      if ((uint)frames > size - queued) return;
      IntPtr to; Check(render.GetBuffer((uint)frames, out to)); Marshal.Copy(data, 0, to, frames * 2); Check(render.ReleaseBuffer((uint)frames, 0));
    };
    for (;;) {
      int got = input.Read(buffer, held, buffer.Length - held);
      if (got <= 0) return 0;
      held += got;
      int frames = held / 2;
      if (frames == 0) continue;
      uint padding; Check(client.GetCurrentPadding(out padding));
      if (padding == 0) write(silence, silence.Length / 2); // a small cushion against Wi-Fi hiccups
      write(buffer, frames);
      if (!started) { Check(client.Start()); started = true; }
      if (held % 2 == 1) buffer[0] = buffer[held - 1];
      held %= 2;
    }
  }
}
'@
exit [PdMic]::Run('${name.replace(/'/g, "''")}', ${MIC_RATE}, $${run})
`;

const powershell = () => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const args = (script: string) => ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

export interface MicProc {
  write(chunk: Buffer): void;
  onExit(cb: () => void): void;
  /** no more sound; the helper ends by itself */
  end(): void;
}

export const realMicProc = (name = CABLE): MicProc => {
  const child = spawn(powershell(), args(PLAY(name, true)), { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  let exited = false;
  const cbs: (() => void)[] = [];
  const done = () => { if (exited) return; exited = true; cbs.forEach((f) => f()); };
  child.on('close', done);
  child.on('error', done);
  child.stdin?.on('error', () => { /* the helper has gone; close follows */ });
  return {
    // while the helper starts, or if the device stops taking sound, at most about 2 s waits here
    write: (chunk) => { if (!exited && child.stdin && child.stdin.writableLength < MIC_RATE * 4) child.stdin.write(chunk); },
    onExit: (cb) => { cbs.push(cb); if (exited) cb(); },
    end: () => { child.stdin?.end(); const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 3000); t.unref(); },
  };
};

/** Whether VB-CABLE's playback end is there. */
export const cableFound = (name = CABLE): Promise<boolean> => new Promise((done) => {
  if (process.platform !== 'win32') return done(false);
  const child = spawn(powershell(), args(PLAY(name, false)), { stdio: 'ignore', windowsHide: true, timeout: 20_000 });
  child.on('close', (code) => done(code === 0));
  child.on('error', () => done(false));
});

/** One phone at a time is the microphone. */
export class MicHub {
  private proc: MicProc | null = null;
  private talking = false;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private gone: () => void = () => {};
  private readonly lingerMs: number;
  private readonly spawnFn: () => MicProc;
  private readonly findFn: () => Promise<boolean>;
  private seen: { at: number; found: boolean } | null = null;

  constructor(spawnFn: () => MicProc = realMicProc, findFn: () => Promise<boolean> = cableFound, lingerMs = 5000) { this.spawnFn = spawnFn; this.findFn = findFn; this.lingerMs = lingerMs; }

  get busy(): boolean { return this.talking; }

  async available(): Promise<boolean> {
    if (!this.seen || Date.now() - this.seen.at > (this.seen.found ? 60_000 : 5_000)) this.seen = { at: Date.now(), found: await this.findFn() };
    return this.seen.found;
  }

  /**
   * null while another phone is talking. `onEnd` runs if the sound stops being taken. The helper stays a few seconds after
   * a phone stops, so the phone's next request (every few minutes) carries straight on.
   */
  open(onEnd: () => void): { write: (chunk: Buffer) => void; close: () => void } | null {
    if (this.talking) return null;
    if (this.idle) clearTimeout(this.idle);
    if (!this.proc) {
      const fresh = this.proc = this.spawnFn();
      fresh.onExit(() => {
        if (this.proc !== fresh) return;
        this.proc = null;
        this.seen = null;
        const talking = this.talking;
        this.talking = false;
        if (talking) this.gone();
      });
    }
    const proc = this.proc!;
    this.talking = true;
    this.gone = onEnd;
    let open = true;
    return {
      write: (chunk) => { if (open && this.proc === proc) proc.write(chunk); },
      close: () => {
        if (!open || this.proc !== proc) return;
        open = false;
        this.talking = false;
        this.idle = setTimeout(() => { if (this.proc === proc && !this.talking) { this.proc = null; proc.end(); } }, this.lingerMs);
        this.idle.unref();
      },
    };
  }
}
