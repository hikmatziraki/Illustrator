import type { ReactNode } from "react";

/** Original stroke icons drawn for Vector Studio (no Adobe marks/assets). */
function Svg({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const LogoMark = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 20C4 12 8 4 20 4c0 8-4 14-12 16" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="4" cy="20" r="2.1" fill="var(--accent)" />
    <circle cx="20" cy="4" r="2.1" fill="var(--text)" />
    <path d="M4 20C8 14 14 8 20 4" stroke="var(--text-dim)" strokeWidth="1.4" strokeDasharray="2.5 2.5" />
  </svg>
);

export const IconSelect = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M5 3l14 7-6.5 1.5L9 18 5 3z" fill="currentColor" stroke="none" /></Svg>
);
export const IconHand = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M8 12V5.5a1.5 1.5 0 013 0V11m0-6.5v-1a1.5 1.5 0 013 0V11m0-6a1.5 1.5 0 013 0v7m0-4a1.5 1.5 0 013 0v5c0 4-3 7-7.5 7S7 17 5.2 14.3L4 12.4c-.6-1 .8-2.1 1.8-1.4L8 12.5" />
  </Svg>
);
export const IconZoom = ({ size }: { size?: number }) => (
  <Svg size={size}><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21M10.5 8v5M8 10.5h5" /></Svg>
);
export const IconCompare = ({ size }: { size?: number }) => (
  <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" strokeDasharray="2 2" /><path d="M8.5 10l-2 2 2 2M15.5 10l2 2-2 2" /></Svg>
);
export const IconOutline = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M4 19C4 10 9 5 20 5c0 7-4 12-11 13" strokeDasharray="3 2" />
    <circle cx="4" cy="19" r="1.8" fill="currentColor" stroke="none" />
    <circle cx="20" cy="5" r="1.8" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="11" r="1.8" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconEye = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></Svg>
);
export const IconEyeOff = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M3 3l18 18M10.6 6c.4-.1.9-.1 1.4-.1 6 0 9.5 6.1 9.5 6.1a17 17 0 01-2.7 3.2M6.3 8A16.6 16.6 0 002.5 12S6 18.5 12 18.5c1.2 0 2.3-.3 3.3-.7" /></Svg>
);
export const IconDownload = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M12 3v11m0 0l-4-4m4 4l4-4M4 19h16" /></Svg>
);
export const IconOpen = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" /></Svg>
);
export const IconSave = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M5 3h12l4 4v13a1 1 0 01-1 1H5a1 1 0 01-1-1V4a1 1 0 011-1z" /><path d="M8 3v5h8V3M8 21v-7h8v7" /></Svg>
);
export const IconUser = ({ size }: { size?: number }) => (
  <Svg size={size}><circle cx="12" cy="8" r="3.6" /><path d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5" /></Svg>
);
export const IconSun = ({ size }: { size?: number }) => (
  <Svg size={size}><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4m0-14.2l-1.4 1.4M6.3 17.7l-1.4 1.4" /></Svg>
);
export const IconMoon = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M20 14.5A8.5 8.5 0 119.5 4a7 7 0 0010.5 10.5z" /></Svg>
);
export const IconX = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M5 5l14 14M19 5L5 19" /></Svg>
);
export const IconFit = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>
);
export const IconTrash = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13M10 11v6m4-6v6" /></Svg>
);
export const IconArchive = ({ size }: { size?: number }) => (
  <Svg size={size}><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10a1 1 0 001 1h12a1 1 0 001-1V9M10 13h4" /></Svg>
);
export const IconPanels = ({ size }: { size?: number }) => (
  <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /><path d="M18 8h.01M18 12h.01" /></Svg>
);
export const IconArtboard = ({ size }: { size?: number }) => (
  <svg width={size ?? 20} height={size ?? 20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M6 3v3M6 18v3M18 3v3M18 18v3M3 6h3M18 6h3M3 18h3M18 18h3" />
    <rect x="6" y="6" width="12" height="12" />
  </svg>
);

export const IconUpload = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M12 16V4m0 0L8 8m4-4l4 4M4 20h16" /></Svg>
);

export const IconUndo = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M8 5L4 9l4 4" /><path d="M4 9h9a6 6 0 016 6v1" /></Svg>
);
export const IconRedo = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M16 5l4 4-4 4" /><path d="M20 9h-9a6 6 0 00-6 6v1" /></Svg>
);

export const IconEraser = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M5 15l7.5-9.5a2 2 0 012.8 0l3.2 3.2a2 2 0 010 2.8L12 20H7.5L5 17.5A2 2 0 015 15z" />
    <path d="M11 20h10" />
    <path d="M7 4l.01 2M11 2l.01 2M15 4l.01 2" />
  </Svg>
);
export const IconImage = ({ size }: { size?: number }) => (
  <Svg size={size}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="10" r="1.6" /><path d="M3 17l5-5 4 4 3-3 6 6" /></Svg>
);
export const IconSparkles = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7L12 3z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15zM5 16l.6 1.6L7 18l-1.4.5L5 20l-.6-1.5L3 18l1.4-.4L5 16z" />
  </Svg>
);

export const IconKnife = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M4 20L14.5 9.5c.8-.8 2-.8 2.9.1l1.1 1.1c.9.9.9 2.1.1 2.9L8 24" transform="translate(-1.5 -3.5) scale(0.92)" />
    <path d="M3 21l3-1-1-3-2 4z" />
    <path d="M14 3c2 1 4 3 5 5-2 0-4-.6-5.6-2L14 3z" />
  </Svg>
);
export const IconLasso = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M12 3a7 7 0 107 7" />
    <path d="M19 3v4h-4" />
    <path d="M9 21c2.5-.5 3-1.5 3-3" />
  </Svg>
);
export const IconLock = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 018 0v3" />
    <path d="M12 15v2" />
  </Svg>
);
export const IconUnlock = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 017.5-2" />
    <path d="M12 15v2" />
  </Svg>
);
export const IconSplit = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <rect x="3" y="7" width="7" height="10" rx="1.5" />
    <rect x="14" y="7" width="7" height="10" rx="1.5" />
    <path d="M12 4v2M12 18v2" />
  </Svg>
);
export const IconChevronUp = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M6 14l6-6 6 6" /></Svg>
);
export const IconChevronDown = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M6 10l6 6 6-6" /></Svg>
);

/* Phase 2 drawing tools (original glyphs) */
export const IconDirect = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M6 3l13 8-7.5 1L9 19 6 3z" fill="none" strokeWidth="1.8" /><circle cx="6" cy="3" r="1.6" fill="currentColor" stroke="none" /></Svg>
);
export const IconPen = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M12 3l5 8-5 10-5-10 5-8z" /><path d="M12 11v7" strokeDasharray="2 1.6" /><circle cx="12" cy="3" r="1.4" fill="currentColor" stroke="none" /><circle cx="7" cy="11" r="1.4" fill="currentColor" stroke="none" /><circle cx="17" cy="11" r="1.4" fill="currentColor" stroke="none" /></Svg>
);
export const IconPencil = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1z" /><path d="M14.5 6.5l3 3" /></Svg>
);
export const IconRect = ({ size }: { size?: number }) => (
  <Svg size={size}><rect x="3.5" y="6" width="17" height="12" rx="1" /></Svg>
);
export const IconEllipse = ({ size }: { size?: number }) => (
  <Svg size={size}><circle cx="12" cy="12" r="8.5" /></Svg>
);
export const IconPolygon = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M12 3.5l8 5.8-3 9.2H7L4 9.3l8-5.8z" /></Svg>
);
export const IconStar = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6L12 16.7l-5.4 2.9 1.1-6L3.2 9.4l6.1-.8L12 3z" /></Svg>
);
export const IconLine = ({ size }: { size?: number }) => (
  <Svg size={size}><path d="M5 19L19 5" /><circle cx="5" cy="19" r="1.5" fill="currentColor" stroke="none" /><circle cx="19" cy="5" r="1.5" fill="currentColor" stroke="none" /></Svg>
);
