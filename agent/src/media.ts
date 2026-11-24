import { createHash } from 'node:crypto';
import { AudioBridge, launchScript, type Launcher } from './audio.ts';

/**
 * What is playing on the PC, and which sound device is in use, through Windows' own interfaces (the media session list
 * and Core Audio), by a small fixed PowerShell program. What it can do is deliberately narrow:
 *   - read the title, artist, album, cover, position and player of media sessions;
 *   - play/pause, skip or seek a session;
 *   - list the sound devices and make one the default.
 * The program text is fixed here. The only client values that reach it are a player id and a device id, each of which
 * must match a strict pattern AND be in the list the PC just reported, and a position the agent formatted as a number.
 */

const CSHARP = String.raw`
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class PbEnumCom {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPbEnum { int EnumAudioEndpoints(int f, int s, out IPbColl d); int GetDefaultAudioEndpoint(int flow, int role, out IPbDev dev); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPbColl { int GetCount(out int c); int Item(int i, out IPbDev d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPbDev { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int a, out IPbStore p); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int s); }
[StructLayout(LayoutKind.Sequential)] struct PbKey { public Guid f; public int p; }
[StructLayout(LayoutKind.Explicit, Size = 24)] struct PbVar { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; }
[Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPbStore { int GetCount(out int c); int GetAt(int i, out PbKey k); int GetValue(ref PbKey k, out PbVar v); }
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PbPolicyCom {}
[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IPbPolicy { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
public static class PbDevices {
  static string Esc(string s) { var b = new StringBuilder(); foreach (char c in s ?? "") { if (c < 32 || c > 126 || c == '"' || c == '\\') b.Append("\\u" + ((int)c).ToString("x4")); else b.Append(c); } return b.ToString(); }
  static string List(IPbEnum e, int flow) {
    IPbColl c; e.EnumAudioEndpoints(flow, 1, out c); int n; c.GetCount(out n); IPbDev def; string defId = ""; if (e.GetDefaultAudioEndpoint(flow, 0, out def) == 0) def.GetId(out defId);
    var parts = new List<string>();
    for (int i = 0; i < n && i < 16; i++) { IPbDev d; c.Item(i, out d); string id; d.GetId(out id); IPbStore s; d.OpenPropertyStore(0, out s); var k = new PbKey { f = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), p = 14 }; PbVar v; s.GetValue(ref k, out v); parts.Add("{\"id\":\"" + Esc(id) + "\",\"name\":\"" + Esc(Marshal.PtrToStringUni(v.p)) + "\",\"isDefault\":" + (id == defId ? "true" : "false") + "}"); }
    return "[" + string.Join(",", parts) + "]";
  }
  public static string All() { var e = (IPbEnum)new PbEnumCom(); return "{\"outputs\":" + List(e, 0) + ",\"inputs\":" + List(e, 1) + "}"; }
  public static void SetDefault(string id) { var p = (IPbPolicy)new PbPolicyCom(); for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, role)); }
}
`;

const LOOP = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition $cs -Language CSharp
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -match '^IAsyncOperation.1$' } | Select-Object -First 1
function Wait-Op($op, [type]$t) { $k = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $k.Wait(4000)) { throw 'timeout' }; $k.Result }
$MgrT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$PropT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$StreamT = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$InT = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$AsRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [type[]]@($InT))
$mgr = Wait-Op ($MgrT::RequestAsync()) $MgrT
function Find-Session($id) {
  if ($id -eq '-') { $c = $mgr.GetCurrentSession(); if ($c) { return $c }; return @($mgr.GetSessions()) | Select-Object -First 1 }
  foreach ($s in $mgr.GetSessions()) { if ($s.SourceAppUserModelId -ceq $id) { return $s } }
  return $null
}
function Get-Now($id) {
  $players = @($mgr.GetSessions() | ForEach-Object { @{ id = $_.SourceAppUserModelId; status = [string]$_.GetPlaybackInfo().PlaybackStatus } })
  $s = Find-Session $id; $cur = $null
  if ($s) {
    $p = $s.GetPlaybackInfo(); $t = $s.GetTimelineProperties(); $m = $null
    try { $m = Wait-Op ($s.TryGetMediaPropertiesAsync()) $PropT } catch { }
    $c = $p.Controls
    $cur = @{ id = $s.SourceAppUserModelId; status = [string]$p.PlaybackStatus; title = [string]$m.Title; artist = [string]$m.Artist; album = [string]$m.AlbumTitle; position = [math]::Round($t.Position.TotalSeconds, 1); duration = [math]::Round($t.EndTime.TotalSeconds, 1); at = $t.LastUpdatedTime.ToUnixTimeMilliseconds(); canSeek = [bool]$c.IsPlaybackPositionEnabled; canNext = [bool]$c.IsNextEnabled; canPrev = [bool]$c.IsPreviousEnabled; canToggle = [bool]($c.IsPlayPauseToggleEnabled -or $c.IsPlayEnabled -or $c.IsPauseEnabled); hasCover = [bool]($m -and $m.Thumbnail) }
  }
  return (@{ players = $players; current = $cur } | ConvertTo-Json -Compress -Depth 4)
}
function Get-Cover($id) {
  $s = Find-Session $id; if (-not $s) { return '{"cover":null}' }
  $m = Wait-Op ($s.TryGetMediaPropertiesAsync()) $PropT; if (-not $m.Thumbnail) { return '{"cover":null}' }
  $st = Wait-Op ($m.Thumbnail.OpenReadAsync()) $StreamT
  $io = $AsRead.Invoke($null, @($st))
  try {
    $ms = New-Object System.IO.MemoryStream; $buf = New-Object byte[] 65536
    while (($n = $io.Read($buf, 0, 65536)) -gt 0) { $ms.Write($buf, 0, $n); if ($ms.Length -gt 600000) { return '{"cover":null}' } }
    return '{"cover":"' + [Convert]::ToBase64String($ms.ToArray()) + '"}'
  } finally { $io.Dispose() }
}
function Send-Act($id, $a, $sec) {
  $s = Find-Session $id; if (-not $s) { return '{"ok":false}' }
  switch ($a) {
    'toggle' { $op = $s.TryTogglePlayPauseAsync() }
    'next' { $op = $s.TrySkipNextAsync() }
    'prev' { $op = $s.TrySkipPreviousAsync() }
    'seek' { $op = $s.TryChangePlaybackPositionAsync([long]([double]::Parse($sec, [Globalization.CultureInfo]::InvariantCulture) * 10000000)) }
    default { return '{"error":"unknown"}' }
  }
  $r = Wait-Op $op ([bool])
  return '{"ok":' + $r.ToString().ToLower() + '}'
}
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'quit') { break }
  try {
    $w = $line.Split(' ')
    switch ($w[0]) {
      'now' { $out = Get-Now $w[1] }
      'cover' { $out = Get-Cover $w[1] }
      'act' { $out = Send-Act $w[1] $w[2] $w[3] }
      'devs' { $out = [PbDevices]::All() }
      'setdev' { [PbDevices]::SetDefault($w[1]); $out = '{"ok":true}' }
      default { $out = '{"error":"unknown"}' }
    }
  } catch { $out = '{"error":"failed"}' }
  [Console]::Out.WriteLine($out)
}
`;

export function mediaScript(): string {
  return `$cs = @'\n${CSHARP}\n'@\n${LOOP}`;
}

export const launchMedia: Launcher = () => launchScript(mediaScript())();

/** A media session's id, e.g. "Spotify.exe" or "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify". */
export const PLAYER_RE = /^[A-Za-z0-9][A-Za-z0-9._!+~-]{0,159}$/;
/** A Windows sound device id, e.g. "{0.0.0.00000000}.{xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx}". */
export const DEVICE_RE = /^\{[0-9.]{1,24}\}\.\{[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}$/;

const KNOWN: [RegExp, string][] = [[/spotify/i, 'Spotify'], [/chrome/i, 'Chrome'], [/msedge|edge/i, 'Edge'], [/firefox/i, 'Firefox'], [/brave/i, 'Brave'], [/opera/i, 'Opera'], [/vivaldi/i, 'Vivaldi'], [/zunemusic|mediaplayer/i, 'Media Player'], [/zunevideo/i, 'Movies & TV'], [/vlc/i, 'VLC'], [/itunes|applemusic/i, 'Apple Music'], [/foobar/i, 'foobar2000'], [/tidal/i, 'TIDAL'], [/deezer/i, 'Deezer'], [/amazonmusic/i, 'Amazon Music']];

/** A readable name for a player, from its id. */
export function playerName(id: string): string {
  const hit = KNOWN.find(([re]) => re.test(id));
  if (hit) return hit[1];
  const tail = id.split('!').pop() ?? id;
  return (tail.replace(/\.exe$/i, '').split('.').pop() || id).slice(0, 24);
}

/** The kind of picture, from its first bytes. Anything else (an SVG, a script) is refused, so only real images reach the page. */
export function imageType(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/bmp' | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  return null;
}

export interface NowTrack { player: string; playerName: string; status: 'playing' | 'paused' | 'stopped'; title: string; artist: string; album: string; position: number; duration: number; at: number; canSeek: boolean; canNext: boolean; canPrev: boolean; canToggle: boolean; coverKey: string | null }
export interface NowPlaying { players: { id: string; name: string; status: 'playing' | 'paused' | 'stopped' }[]; selected: string | null; track: NowTrack | null }
export interface SoundDevice { id: string; name: string; isDefault: boolean }
export interface SoundDevices { outputs: SoundDevice[]; inputs: SoundDevice[] }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const statusOf = (v: unknown): 'playing' | 'paused' | 'stopped' => (v === 'Playing' ? 'playing' : v === 'Paused' ? 'paused' : 'stopped');

/** Turns the helper's reply into what the phone may see: known fields, cut to length, with ids that pass the pattern. */
export function parseNow(raw: unknown, selected: string | null): NowPlaying {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { players?: unknown; current?: unknown };
  const seen = new Set<string>();
  const list = Array.isArray(r.players) ? r.players : r.players ? [r.players] : [];
  const players: NowPlaying['players'] = [];
  for (const p of list.slice(0, 12) as { id?: unknown; status?: unknown }[]) {
    if (typeof p?.id !== 'string' || !PLAYER_RE.test(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    players.push({ id: p.id, name: playerName(p.id), status: statusOf(p.status) });
  }
  const c = r.current as Record<string, unknown> | null | undefined;
  let track: NowTrack | null = null;
  if (c && typeof c.id === 'string' && PLAYER_RE.test(c.id)) {
    const title = text(c.title, 120), artist = text(c.artist, 80), album = text(c.album, 80);
    const coverKey = c.hasCover === true ? createHash('sha256').update(`${c.id}\n${title}\n${artist}\n${album}`).digest('base64url').slice(0, 16) : null;
    track = { player: c.id, playerName: playerName(c.id), status: statusOf(c.status), title, artist, album, position: num(c.position), duration: num(c.duration), at: num(c.at), canSeek: c.canSeek === true, canNext: c.canNext === true, canPrev: c.canPrev === true, canToggle: c.canToggle === true, coverKey };
  }
  return { players, selected: selected && seen.has(selected) ? selected : null, track };
}

export function parseDevices(raw: unknown): SoundDevices {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { outputs?: unknown; inputs?: unknown };
  const list = (v: unknown): SoundDevice[] => (Array.isArray(v) ? v : []).slice(0, 16).flatMap((d: { id?: unknown; name?: unknown; isDefault?: unknown }) => (typeof d?.id === 'string' && DEVICE_RE.test(d.id) ? [{ id: d.id, name: text(d.name, 80) || 'Sound device', isDefault: d.isDefault === true }] : []));
  return { outputs: list(r.outputs), inputs: list(r.inputs) };
}

export type NowAction = 'toggle' | 'next' | 'prev' | 'seek';

/** Talks to the helper. One reading is shared for a moment, so several phones or a quick refresh do not each ask Windows. */
export class MediaHelper {
  private readonly bridge: AudioBridge;
  private readonly now: () => number;
  private selected: string | null = null;
  private cached: { at: number; value: NowPlaying } | null = null;
  private cover: { key: string; type: string; data: string } | null = null;

  constructor(o: { launch?: Launcher; platform?: NodeJS.Platform; now?: () => number; timeoutMs?: number } = {}) {
    this.bridge = new AudioBridge({ launch: o.launch ?? launchMedia, platform: o.platform, timeoutMs: o.timeoutMs ?? 8000 });
    this.now = o.now ?? Date.now;
  }

  get supported(): boolean { return this.bridge.supported; }
  stop(): void { this.bridge.stop(); }

  async nowPlaying(fresh = false): Promise<NowPlaying> {
    const t = this.now();
    if (!fresh && this.cached && t - this.cached.at < 900) return this.cached.value;
    const value = parseNow(await this.bridge.request(`now ${this.selected ?? '-'}`), this.selected);
    if (this.selected && !value.selected) this.selected = null; // that player closed: back to whatever Windows calls current
    this.cached = { at: t, value };
    return value;
  }

  /** The picture for the current track, checked to be a real image. Kept until the track changes. */
  async coverArt(key: string): Promise<{ type: string; data: string } | null> {
    if (this.cover?.key === key) return { type: this.cover.type, data: this.cover.data };
    const n = await this.nowPlaying(true);
    if (!n.track || n.track.coverKey !== key) return null;
    const r = await this.bridge.request(`cover ${n.track.player}`);
    if (typeof r?.cover !== 'string') return null;
    const bytes = Buffer.from(r.cover, 'base64');
    const type = imageType(bytes);
    if (!type || bytes.length > 600_000) return null;
    this.cover = { key, type, data: r.cover };
    return { type, data: r.cover };
  }

  /** Only a player the PC is showing right now can be chosen. */
  async choose(id: string | null): Promise<boolean> {
    if (id !== null) {
      if (!PLAYER_RE.test(id)) return false;
      const n = await this.nowPlaying(true);
      if (!n.players.some((p) => p.id === id)) return false;
    }
    this.selected = id;
    this.cached = null;
    return true;
  }

  async act(action: NowAction, position?: number): Promise<boolean> {
    const n = await this.nowPlaying(true);
    if (!n.track) return false;
    let line = `act ${n.track.player} ${action}`;
    if (action === 'seek') {
      if (!n.track.canSeek || position === undefined || position > n.track.duration) return false;
      line += ` ${position.toFixed(1)}`;
    }
    const r = await this.bridge.request(line);
    this.cached = null;
    return r?.ok === true;
  }

  async devices(): Promise<SoundDevices> { return parseDevices(await this.bridge.request('devs')); }

  /** Only a device the PC listed just now can become the default. */
  async setDevice(id: string): Promise<boolean> {
    if (!DEVICE_RE.test(id)) return false;
    const d = await this.devices();
    if (![...d.outputs, ...d.inputs].some((x) => x.id === id)) return false;
    return (await this.bridge.request(`setdev ${id}`))?.ok === true;
  }
}
