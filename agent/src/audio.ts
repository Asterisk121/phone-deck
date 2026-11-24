import { spawn as nodeSpawn } from 'node:child_process';

/**
 * Sound on the PC through Windows' own audio interfaces (Core Audio), by a small fixed PowerShell program
 * that stays running while the phone is using it. What it can do is deliberately narrow:
 *   - read the master volume, the microphone mute state, and the live loudness (peak) of what is playing;
 *   - set the master volume (0 to 1), mute or unmute the microphone, and set the volume of one running app.
 * Push-to-talk opens the microphone only while held: if the agent goes away mid-hold, this program closes it again.
 * The program text is fixed here. The agent writes it single-word commands built from numbers it has
 * checked; nothing a client sent is ever placed in the script. No sound is recorded or leaves the PC:
 * only a loudness number reaches the phone.
 */

const CSHARP = String.raw`
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int s, out IntPtr d); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice dev); int RegisterEndpointNotificationCallback(IntPtr c); int UnregisterEndpointNotificationCallback(IntPtr c); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int a, out IntPtr p); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int s); }
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int RegisterControlChangeNotify(IntPtr n); int UnregisterControlChangeNotify(IntPtr n); int GetChannelCount(out int c); int SetMasterVolumeLevel(float l, ref Guid g); int SetMasterVolumeLevelScalar(float l, ref Guid g); int GetMasterVolumeLevel(out float l); int GetMasterVolumeLevelScalar(out float l); int SetChannelVolumeLevel(uint c, float l, ref Guid g); int SetChannelVolumeLevelScalar(uint c, float l, ref Guid g); int GetChannelVolumeLevel(uint c, out float l); int GetChannelVolumeLevelScalar(uint c, out float l); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid g); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); int GetVolumeStepInfo(out uint s, out uint c); int VolumeStepUp(ref Guid g); int VolumeStepDown(ref Guid g); int QueryHardwareSupport(out uint m); int GetVolumeRange(out float a, out float b, out float c); }
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioMeterInformation { int GetPeakValue(out float p); int GetMeteringChannelCount(out int c); int GetChannelsPeakValues(int n, [In, Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] float[] p); int QueryHardwareSupport(out int m); }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 { int GetAudioSessionControl(IntPtr g, int f, out IntPtr c); int GetSimpleAudioVolume(IntPtr g, int f, out IntPtr v); int GetSessionEnumerator(out IAudioSessionEnumerator e); int RegisterSessionNotification(IntPtr n); int UnregisterSessionNotification(IntPtr n); int RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr n); int UnregisterDuckNotification(IntPtr n); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator { int GetCount(out int c); int GetSession(int i, out IAudioSessionControl2 s); }
[Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 { int GetState(out int s); int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string n); int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string n, ref Guid g); int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string p); int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string p, ref Guid g); int GetGroupingParam(out Guid g); int SetGroupingParam(ref Guid g, ref Guid c); int RegisterAudioSessionNotification(IntPtr n); int UnregisterAudioSessionNotification(IntPtr n); int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetProcessId(out uint pid); int IsSystemSoundsSession(); int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool o); }
[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume { int SetMasterVolume(float l, ref Guid g); int GetMasterVolume(out float l); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid g); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
public static class PbAudio {
  static Guid none = Guid.Empty;
  static IMMDevice Dev(int flow) { var e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom(); IMMDevice d; e.GetDefaultAudioEndpoint(flow, 1, out d); return d; }
  static T Act<T>(IMMDevice d, string iid) { Guid g = new Guid(iid); object o; d.Activate(ref g, 23, IntPtr.Zero, out o); return (T)o; }
  static IAudioEndpointVolume Vol(int flow) { return Act<IAudioEndpointVolume>(Dev(flow), "5CDF2C82-841E-4546-9722-0CF74078229A"); }
  public static string State() {
    var sb = new StringBuilder("{");
    try { var v = Vol(0); float l; bool m; v.GetMasterVolumeLevelScalar(out l); v.GetMute(out m); sb.Append("\"volume\":" + l.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + ",\"muted\":" + (m ? "true" : "false")); } catch { sb.Append("\"volume\":null,\"muted\":null"); }
    try { var v = Vol(1); bool m; v.GetMute(out m); sb.Append(",\"micMuted\":" + (m ? "true" : "false")); } catch { sb.Append(",\"micMuted\":null"); }
    sb.Append(",\"sessions\":["); sb.Append(Sessions()); sb.Append("]}"); return sb.ToString();
  }
  public static string Level() {
    try { var m = Act<IAudioMeterInformation>(Dev(0), "C02216F6-8C67-4B5B-9D00-D008E73E0064"); int n; m.GetMeteringChannelCount(out n); if (n < 1) return "[0,0]"; var p = new float[n]; m.GetChannelsPeakValues(n, p); var inv = System.Globalization.CultureInfo.InvariantCulture; return "[" + p[0].ToString("0.###", inv) + "," + p[n > 1 ? 1 : 0].ToString("0.###", inv) + "]"; } catch { return "[0,0]"; }
  }
  public static void SetVolume(float v) { Vol(0).SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, v)), ref none); }
  public static void SetMuted(bool m) { Vol(0).SetMute(m, ref none); }
  public static void SetMic(bool m) { Vol(1).SetMute(m, ref none); }
  static string Sessions() {
    var parts = new List<string>();
    try {
      var mgr = Act<IAudioSessionManager2>(Dev(0), "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"); IAudioSessionEnumerator en; mgr.GetSessionEnumerator(out en); int c; en.GetCount(out c);
      for (int i = 0; i < c && parts.Count < 12; i++) {
        IAudioSessionControl2 s; en.GetSession(i, out s); uint pid; s.GetProcessId(out pid); if (pid == 0) continue;
        string name = ""; try { name = Process.GetProcessById((int)pid).ProcessName; } catch { continue; }
        float lv; bool mu; var sv = (ISimpleAudioVolume)s; sv.GetMasterVolume(out lv); sv.GetMute(out mu);
        parts.Add("{\"pid\":" + pid + ",\"name\":\"" + name.Replace("\\", "").Replace("\"", "") + "\",\"volume\":" + lv.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + ",\"muted\":" + (mu ? "true" : "false") + "}");
      }
    } catch { }
    return string.Join(",", parts);
  }
  public static bool SetSession(uint pid, float v) {
    var mgr = Act<IAudioSessionManager2>(Dev(0), "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"); IAudioSessionEnumerator en; mgr.GetSessionEnumerator(out en); int c; en.GetCount(out c);
    for (int i = 0; i < c; i++) { IAudioSessionControl2 s; en.GetSession(i, out s); uint p; s.GetProcessId(out p); if (p == pid) { ((ISimpleAudioVolume)s).SetMasterVolume(Math.Max(0f, Math.Min(1f, v)), ref none); return true; } }
    return false;
  }
}
`;

/** The loop: one command per line in, one JSON line out. Anything unexpected answers {"error":...}. */
const LOOP = String.raw`
Add-Type -TypeDefinition $cs -Language CSharp
$guard = $false
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'quit') { break }
  try {
    $w = $line.Split(' ')
    switch ($w[0]) {
      'state' { $out = [PbAudio]::State() }
      'level' { $out = [PbAudio]::Level() }
      'vol'   { [PbAudio]::SetVolume([single]::Parse($w[1], [Globalization.CultureInfo]::InvariantCulture)); $out = '{"ok":true}' }
      'mute'  { [PbAudio]::SetMuted($w[1] -eq '1'); $out = '{"ok":true}' }
      'mic'   { [PbAudio]::SetMic($w[1] -eq '1'); $out = '{"ok":true}' }
      'ptt'   { if ($w[1] -eq '1') { $guard = $true; [PbAudio]::SetMic($false) } else { [PbAudio]::SetMic($true); $guard = $false }; $out = '{"ok":true}' }
      'svol'  { $ok = [PbAudio]::SetSession([uint32]::Parse($w[1]), [single]::Parse($w[2], [Globalization.CultureInfo]::InvariantCulture)); $out = '{"ok":' + $ok.ToString().ToLower() + '}' }
      default { $out = '{"error":"unknown"}' }
    }
  } catch { $out = '{"error":"failed"}' }
  [Console]::Out.WriteLine($out)
}
if ($guard) { try { [PbAudio]::SetMic($true) } catch { } }
`;

export function audioScript(): string {
  return `$cs = @'\n${CSHARP}\n'@\n${LOOP}`;
}

// ---------------------------------------------------------------- the bridge to that program
export interface Proc {
  write(line: string): void;
  onLine(cb: (line: string) => void): void;
  onExit(cb: () => void): void;
  kill(): void;
}
export type Launcher = () => Proc;

/** Starts a fixed PowerShell program. The script travels as an encoded command, so no file is written. */
export const launchScript = (script: string): Launcher => () => {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = nodeSpawn(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  const lines: ((l: string) => void)[] = [];
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      for (const cb of lines) cb(l);
    }
  });
  child.stdin!.on('error', () => {});
  return {
    write: (l) => { child.stdin!.write(l + '\n'); },
    onLine: (cb) => { lines.push(cb); },
    onExit: (cb) => { child.once('exit', cb); },
    kill: () => { try { child.kill(); } catch { /* already gone */ } },
  };
};

export const launchPowerShell: Launcher = () => launchScript(audioScript())();

export interface Session { pid: number; name: string; volume: number; muted: boolean }
export interface AudioState { volume: number | null; muted: boolean | null; micMuted: boolean | null; sessions: Session[] }

/**
 * One long-lived helper, started when something needs it and stopped after a minute of quiet. Requests are
 * answered one at a time, each with a deadline, so a stuck helper cannot hold up the agent.
 */
export class AudioBridge {
  private proc: Proc | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending: ((line: string) => void) | null = null;
  private idle: NodeJS.Timeout | undefined;
  private readonly launch: Launcher;
  private readonly platform: NodeJS.Platform;
  private readonly timeoutMs: number;
  private readonly idleMs: number;

  constructor(o: { launch?: Launcher; platform?: NodeJS.Platform; timeoutMs?: number; idleMs?: number } = {}) {
    this.launch = o.launch ?? launchPowerShell;
    this.platform = o.platform ?? process.platform;
    this.timeoutMs = o.timeoutMs ?? 6000;
    this.idleMs = o.idleMs ?? 60_000;
  }

  get supported(): boolean { return this.platform === 'win32'; }

  private start(): Promise<void> {
    if (this.ready && this.proc) return this.ready;
    const p = this.launch();
    this.proc = p;
    let onReady: () => void = () => {};
    this.ready = new Promise<void>((res) => { onReady = res; });
    p.onLine((line) => {
      if (line === '{"ready":true}') { onReady(); return; } // the whole line: a song could be called "ready"
      const cb = this.pending;
      this.pending = null;
      cb?.(line);
    });
    p.onExit(() => { if (this.proc === p) { this.proc = null; this.ready = null; this.pending?.('{"error":"stopped"}'); this.pending = null; } });
    return this.ready;
  }

  private touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.idleMs);
    this.idle.unref?.();
  }

  stop(): void {
    clearTimeout(this.idle);
    const p = this.proc;
    this.proc = null;
    this.ready = null;
    p?.kill();
  }

  /** Keeps the helper alive through a quiet stretch (a held push-to-talk key). */
  keep(): void { if (this.proc) this.touch(); }

  /** Sends one command and resolves with the parsed reply, or rejects. */
  request(line: string): Promise<any> {
    const run = async () => {
      if (!this.supported) throw new Error('unsupported');
      await Promise.race([this.start(), new Promise((_, rej) => setTimeout(() => rej(new Error('helper did not start')), 20_000).unref?.())]);
      this.touch();
      const proc = this.proc!;
      return new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => { this.pending = null; this.stop(); reject(new Error('timeout')); }, this.timeoutMs);
        this.pending = (reply) => {
          clearTimeout(timer);
          try { const v = JSON.parse(reply); v && v.error ? reject(new Error(String(v.error))) : resolve(v); } catch { reject(new Error('bad reply')); }
        };
        proc.write(line);
      });
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async state(): Promise<AudioState> {
    const s = await this.request('state');
    return { volume: s.volume ?? null, muted: s.muted ?? null, micMuted: s.micMuted ?? null, sessions: Array.isArray(s.sessions) ? s.sessions : [] };
  }
  async level(): Promise<[number, number]> {
    const v = await this.request('level');
    return [Number(v[0]) || 0, Number(v[1]) || 0];
  }
  setVolume(v: number): Promise<unknown> { return this.request(`vol ${v.toFixed(3)}`); }
  setMuted(m: boolean): Promise<unknown> { return this.request(`mute ${m ? 1 : 0}`); }
  setMic(m: boolean): Promise<unknown> { return this.request(`mic ${m ? 1 : 0}`); }
  ptt(on: boolean): Promise<unknown> { return this.request(`ptt ${on ? 1 : 0}`); }
  setSession(pid: number, v: number): Promise<any> { return this.request(`svol ${pid} ${v.toFixed(3)}`); }
}
