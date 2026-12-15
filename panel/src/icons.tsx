import type { ReactNode } from 'react';

/** One authored icon set: 24px grid, 1.75 stroke, round caps and joins, colour from the text (currentColor). */
function Svg({ children, size = 24, label }: { children: ReactNode; size?: number; label?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {children}
    </svg>
  );
}

type P = { size?: number; label?: string };

export const IconHome = (p: P) => <Svg {...p}><path d="M3 11l9-7 9 7" /><path d="M5 10v9a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1v-9" /></Svg>;
export const IconGauge = (p: P) => <Svg {...p}><path d="M3.5 18a9 9 0 1 1 17 0" /><path d="M12 14l3.5-4" /><circle cx="12" cy="14" r="1.2" /></Svg>;
export const IconCloud = (p: P) => <Svg {...p}><path d="M7 18h10a4 4 0 0 0 .5-7.97A5.5 5.5 0 0 0 7 9.5 4.25 4.25 0 0 0 7 18z" /></Svg>;
export const IconTimer = (p: P) => <Svg {...p}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2" /><path d="M9.5 3h5" /></Svg>;
export const IconSliders = (p: P) => <Svg {...p}><path d="M4 7h10M18 7h2" /><circle cx="16" cy="7" r="2" /><path d="M4 17h2M10 17h10" /><circle cx="8" cy="17" r="2" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const IconCheck = (p: P) => <Svg {...p}><path d="M5 12l5 5 9-10" /></Svg>;
export const IconWarning = (p: P) => <Svg {...p}><path d="M12 4l9 16H3L12 4z" /><path d="M12 10v4M12 17h.01" /></Svg>;
export const IconBolt = (p: P) => <Svg {...p}><path d="M13 3L5 13h6l-1 8 8-10h-6l1-8z" /></Svg>;
export const IconArrowUp = (p: P) => <Svg {...p}><path d="M12 19V5M6 11l6-6 6 6" /></Svg>;
export const IconArrowDown = (p: P) => <Svg {...p}><path d="M12 5v14M6 13l6 6 6-6" /></Svg>;
export const IconSkipBack = (p: P) => <Svg {...p}><path d="M6 6v12" /><path d="M18 6l-8 6 8 6V6z" /></Svg>;
export const IconSkipNext = (p: P) => <Svg {...p}><path d="M18 6v12" /><path d="M6 6l8 6-8 6V6z" /></Svg>;
export const IconPlayPause = (p: P) => <Svg {...p}><path d="M4 6l8 6-8 6V6z" /><path d="M16 6v12M20 6v12" /></Svg>;
const speaker = <path d="M4 10v4h3l4 3V7L7 10H4z" />;
export const IconVolDown = (p: P) => <Svg {...p}>{speaker}<path d="M15 10a3 3 0 0 1 0 4" /></Svg>;
export const IconVolUp = (p: P) => <Svg {...p}>{speaker}<path d="M15 9.5a4 4 0 0 1 0 5" /><path d="M17.5 7a7.5 7.5 0 0 1 0 10" /></Svg>;
export const IconMute = (p: P) => <Svg {...p}>{speaker}<path d="M15 10l5 5M20 10l-5 5" /></Svg>;

// ---- weather, chosen by the description the agent sends (never by emoji)
const cloudBody = <path d="M7 15h9.5a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.2 7.6 3.7 3.7 0 0 0 7 15z" />;
export const IconStar = ({ filled, ...p }: P & { filled?: boolean }) => <Svg {...p}><path d="M12 4l2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z" fill="currentColor" fillOpacity={filled ? 1 : 0} /></Svg>;
export const IconChevronLeft = (p: P) => <Svg {...p}><path d="M14.5 6l-6 6 6 6" /></Svg>;
export const IconChevronRight = (p: P) => <Svg {...p}><path d="M9.5 6l6 6-6 6" /></Svg>;
export const IconMonitor = (p: P) => <Svg {...p}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></Svg>;
export const IconPlus = (p: P) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
export const IconMinus = (p: P) => <Svg {...p}><path d="M5 12h14" /></Svg>;
export const IconStack = (p: P) => <Svg {...p}><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 13l9 5 9-5" /></Svg>;
export const IconSun = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></Svg>;
const IconCloudSun = (p: P) => <Svg {...p}><circle cx="8.5" cy="8" r="3" /><path d="M8.5 2v1M2.5 8h1M4.3 3.8l.7.7M12.7 3.8l-.7.7" /><path d="M9 20h8.5a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 9.2 12.6 3.7 3.7 0 0 0 9 20z" /></Svg>;
const IconCloudPlain = (p: P) => <Svg {...p}>{cloudBody}</Svg>;
const IconFog = (p: P) => <Svg {...p}><path d="M7 12h9.5a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.2 4.6 3.7 3.7 0 0 0 7 12z" /><path d="M4 16h16M6 20h12" /></Svg>;
const IconDrizzle = (p: P) => <Svg {...p}>{cloudBody}<path d="M9 18.5l-.5 1.5M13 18.5l-.5 1.5M17 18.5l-.5 1.5" /></Svg>;
const IconRain = (p: P) => <Svg {...p}>{cloudBody}<path d="M8.5 18l-1 3M12.5 18l-1 3M16.5 18l-1 3" /></Svg>;
const IconSnow = (p: P) => <Svg {...p}>{cloudBody}<path d="M8 19h.01M12 20h.01M16 19h.01M10 21.5h.01M14 21.5h.01" strokeWidth={2.6} /></Svg>;
const IconStorm = (p: P) => <Svg {...p}>{cloudBody}<path d="M12.5 15l-2 3.5h3l-2 3.5" /></Svg>;
const IconQuestion = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" /></Svg>;

export function WeatherIcon({ kind, size = 40 }: { kind: string; size?: number }) {
  const k = kind.toLowerCase();
  const props = { size };
  if (k.includes('thunder')) return <IconStorm {...props} />;
  if (k.includes('snow')) return <IconSnow {...props} />;
  if (k.includes('shower') || k.includes('rain')) return <IconRain {...props} />;
  if (k.includes('drizzle')) return <IconDrizzle {...props} />;
  if (k.includes('fog')) return <IconFog {...props} />;
  if (k.includes('partly') || k.includes('mostly')) return <IconCloudSun {...props} />;
  if (k.includes('overcast')) return <IconCloudPlain {...props} />;
  if (k.includes('clear')) return <IconSun {...props} />;
  return <IconQuestion {...props} />;
}

export const IconDevices = (p: P) => <Svg {...p}><rect x="3" y="5" width="13" height="9" rx="1.5" /><path d="M7 18h5M9.5 14v4" /><rect x="18" y="8" width="3.5" height="11" rx="1.2" /></Svg>;
export const IconLock = (p: P) => <Svg {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>;
export const IconMore = (p: P) => <Svg {...p}><circle cx="5.5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18.5" cy="12" r="1.4" /></Svg>;
export const IconPower = (p: P) => <Svg {...p}><path d="M12 3v8" /><path d="M6.3 6.8a8 8 0 1 0 11.4 0" /></Svg>;

// ---- widget symbols
export const IconCpu = (p: P) => <Svg {...p}><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" /></Svg>;
export const IconMemory = (p: P) => <Svg {...p}><rect x="3" y="7" width="18" height="10" rx="1.5" /><path d="M7 11v2M11 11v2M15 11v2M6 17v2M10 17v2M14 17v2M18 17v2" /></Svg>;
export const IconDrive = (p: P) => <Svg {...p}><rect x="3" y="14" width="18" height="6" rx="2" /><path d="M5 14l2.5-8h9L19 14" /><path d="M17 17h.01" /></Svg>;
export const IconBattery = (p: P) => <Svg {...p}><rect x="3" y="8" width="16" height="9" rx="2" /><path d="M21 11v3M7 11.5v2" /></Svg>;
export const IconGamepad = (p: P) => <Svg {...p}><path d="M7 8h10a5 5 0 0 1 4.9 6l-.6 3a2.6 2.6 0 0 1-4.5 1.2L15 16H9l-1.8 2.2a2.6 2.6 0 0 1-4.5-1.2l-.6-3A5 5 0 0 1 7 8Z" /><path d="M8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01" /></Svg>;
export const IconWifi = (p: P) => <Svg {...p}><path d="M3 9a14 14 0 0 1 18 0M6 12.5a9.5 9.5 0 0 1 12 0M9 16a5 5 0 0 1 6 0" /><path d="M12 19.5h.01" /></Svg>;
export const IconClock = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></Svg>;
export const IconCalendar = (p: P) => <Svg {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></Svg>;
export const IconMoon = (p: P) => <Svg {...p}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></Svg>;
export const IconGlobe = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17" /></Svg>;
export const IconBell = (p: P) => <Svg {...p}><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></Svg>;
export const IconWind = (p: P) => <Svg {...p}><path d="M3 9h10a3 3 0 1 0-3-3M3 14h14a3 3 0 1 1-3 3" /></Svg>;
export const IconCoins = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.2-.6-2.7-1.6M12 6v2M12 16v2" /></Svg>;
export const IconTrendUp = (p: P) => <Svg {...p}><path d="M3 17l6-6 4 4 8-8M15 7h6v6" /></Svg>;
export const IconNews = (p: P) => <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></Svg>;
export const IconHourglass = (p: P) => <Svg {...p}><path d="M7 3h10M7 21h10M8 3v3.5a4 4 0 0 0 1.6 3.2L12 12l-2.4 2.3A4 4 0 0 0 8 17.5V21M16 3v3.5a4 4 0 0 1-1.6 3.2L12 12l2.4 2.3a4 4 0 0 1 1.6 3.2V21" /></Svg>;
export const IconStopwatch = (p: P) => <Svg {...p}><circle cx="12" cy="14" r="7" /><path d="M12 10.5V14l2 1.5M10 3h4M12 3v4" /></Svg>;
export const IconBreath = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="8" /></Svg>;
export const IconNote = (p: P) => <Svg {...p}><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></Svg>;
export const IconCamera = (p: P) => <Svg {...p}><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></Svg>;
export const IconFlipCamera = (p: P) => <Svg {...p}><path d="M4.5 11a7.5 7.5 0 0 1 14-3.5M19.5 4.5v3.5H16M19.5 13a7.5 7.5 0 0 1-14 3.5M4.5 19.5V16H8" /><circle cx="12" cy="12" r="2" /></Svg>;
export const IconCameraOff = (p: P) => <Svg {...p}><path d="M9 6h6.5L17 8h3v11H8M4 8h1.5M4 8v11h2" /><path d="M3 3l18 18" /></Svg>;
export const IconBluetooth = (p: P) => <Svg {...p}><path d="M7 7l10 10-5 4V3l5 4L7 17" /></Svg>;
export const IconBox = (p: P) => <Svg {...p}><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" /><path d="M4 7.5l8 4.5 8-4.5M12 12v9" /></Svg>;
export const IconGpu = (p: P) => <Svg {...p}><rect x="3" y="7" width="18" height="10" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M15 10h3M15 14h3" /></Svg>;
export const IconPulse = (p: P) => <Svg {...p}><path d="M3 12h4l2-6 4 12 2-6h6" /></Svg>;
export const IconHistory = (p: P) => <Svg {...p}><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v4h4M12 8v4l3 2" /></Svg>;
export const IconTrends = (p: P) => <Svg {...p}><path d="M4 19V5M4 19h16" /><path d="M8 15l4-5 3 3 5-6" /></Svg>;
export const IconCores = (p: P) => <Svg {...p}><rect x="4" y="4" width="6" height="6" rx="1.2" /><rect x="14" y="4" width="6" height="6" rx="1.2" /><rect x="4" y="14" width="6" height="6" rx="1.2" /><rect x="14" y="14" width="6" height="6" rx="1.2" /></Svg>;
export const IconList = (p: P) => <Svg {...p}><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></Svg>;
export const IconUpload = (p: P) => <Svg {...p}><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></Svg>;
export const IconPhone = (p: P) => <Svg {...p}><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></Svg>;
export const IconNetwork = (p: P) => <Svg {...p}><path d="M8 20V6M4 10l4-4 4 4M16 4v14M12 14l4 4 4-4" /></Svg>;
export const IconThermo = (p: P) => <Svg {...p}><path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" /><path d="M12 9v7" /></Svg>;
export const IconDrop = (p: P) => <Svg {...p}><path d="M12 3.5C8.5 8 6 10.8 6 14a6 6 0 0 0 12 0c0-3.2-2.5-6-6-10.5z" /></Svg>;
export const IconMic = (p: P) => <Svg {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></Svg>;
export const IconMicOff = (p: P) => <Svg {...p}><path d="M9 6.5V6a3 3 0 0 1 6 0v5a3 3 0 0 1-.4 1.5M5.5 11a6.5 6.5 0 0 0 11 4.6M12 17.5V21" /><path d="M3 3l18 18" /></Svg>;
export const IconPlay = (p: P) => <Svg {...p}><path d="M7 5l12 7-12 7V5z" /></Svg>;
export const IconPause = (p: P) => <Svg {...p}><path d="M8 5v14M16 5v14" /></Svg>;
export const IconReset = (p: P) => <Svg {...p}><path d="M4 12a8 8 0 1 1 2.5 5.8" /><path d="M4 18v-5h5" /></Svg>;
export const IconHold = (p: P) => <Svg {...p}><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10M12 9.5a1.5 1.5 0 0 1 3 0V11M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L4.5 15a1.5 1.5 0 0 1 2.5-1.5L9 15.5" /></Svg>;
