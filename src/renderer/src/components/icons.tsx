import type { ReactNode } from 'react'

function Icon({ size = 18, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      className="tb-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const IconAlignLeft = () => (
  <Icon size={16}>
    <path d="M4 6h16" />
    <path d="M4 10h10" />
    <path d="M4 14h16" />
    <path d="M4 18h10" />
  </Icon>
)

export const IconAlignCenter = () => (
  <Icon size={16}>
    <path d="M4 6h16" />
    <path d="M7 10h10" />
    <path d="M4 14h16" />
    <path d="M7 18h10" />
  </Icon>
)

export const IconAlignRight = () => (
  <Icon size={16}>
    <path d="M4 6h16" />
    <path d="M10 10h10" />
    <path d="M4 14h16" />
    <path d="M10 18h10" />
  </Icon>
)

export const IconOpen = () => (
  <Icon>
    <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />
  </Icon>
)

export const IconText = () => (
  <Icon>
    <path d="M5 7V5h14v2" />
    <path d="M12 5v14" />
    <path d="M9.5 19h5" />
  </Icon>
)

export const IconImage = () => (
  <Icon>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="M20.5 16l-5-5L6 19" />
  </Icon>
)

export const IconSign = () => (
  <Icon>
    <path d="M15 4.5l3.5 3.5L9 17.5H5.5V14z" />
    <path d="M12.5 7l3.5 3.5" />
    <path d="M13 19.5h6.5" />
  </Icon>
)

export const IconSelect = () => (
  <Icon>
    <path d="M6 4.5l12 5.2-5.3 1.8-1.9 5.4z" />
    <path d="M12.8 11.6l4.7 4.7" />
  </Icon>
)

export const IconEdit = () => (
  <Icon>
    <path d="M4.5 19.5h3.8L19 8.8 15.2 5 4.5 15.7z" />
    <path d="M13 7.2l3.8 3.8" />
  </Icon>
)

export const IconUndo = () => (
  <Icon>
    <path d="M8.5 13.5L4 9l4.5-4.5" />
    <path d="M4 9h11a5 5 0 0 1 0 10h-3.5" />
  </Icon>
)

export const IconSearch = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M19.5 19.5l-4.6-4.6" />
  </Icon>
)

export const IconRotateLeft = () => (
  <Icon>
    <rect x="10" y="9.5" width="10" height="11.5" rx="1.5" />
    <path d="M14.5 4.5H10a4.5 4.5 0 0 0-4.5 4.5v3" />
    <path d="M3 9.5l2.5 2.5L8 9.5" />
  </Icon>
)

export const IconRotateRight = () => (
  <Icon>
    <rect x="4" y="9.5" width="10" height="11.5" rx="1.5" />
    <path d="M9.5 4.5H14a4.5 4.5 0 0 1 4.5 4.5v3" />
    <path d="M16 9.5l2.5 2.5L21 9.5" />
  </Icon>
)

export const IconReorder = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
  </Icon>
)

export const IconTrash = () => (
  <Icon>
    <path d="M4.5 7h15" />
    <path d="M9.5 4h5" />
    <path d="M6.5 7l1 12.5h9l1-12.5" />
    <path d="M10 11v5" />
    <path d="M14 11v5" />
  </Icon>
)

export const IconMinus = () => (
  <Icon>
    <path d="M6 12h12" />
  </Icon>
)

export const IconPlus = () => (
  <Icon>
    <path d="M6 12h12" />
    <path d="M12 6v12" />
  </Icon>
)

export const IconFit = () => (
  <Icon>
    <path d="M4.5 9V4.5H9" />
    <path d="M19.5 9V4.5H15" />
    <path d="M4.5 15v4.5H9" />
    <path d="M19.5 15v4.5H15" />
  </Icon>
)

export const IconMore = () => (
  <Icon>
    <circle cx="6" cy="12" r="1.1" />
    <circle cx="12" cy="12" r="1.1" />
    <circle cx="18" cy="12" r="1.1" />
  </Icon>
)

export const IconChevronDown = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M7 10l5 5 5-5" />
  </Icon>
)

export const IconChevronUp = () => (
  <Icon>
    <path d="M7 14.5l5-5 5 5" />
  </Icon>
)

export const IconClose = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M7 7l10 10" />
    <path d="M17 7L7 17" />
  </Icon>
)

export const IconPrint = () => (
  <Icon>
    <path d="M6.5 8.5V4.5h11v4" />
    <path d="M6.5 16.5H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-1.5" />
    <rect x="6.5" y="13.5" width="11" height="6" rx="1" />
  </Icon>
)

export const IconRedo = () => (
  <Icon>
    <path d="M15.5 13.5L20 9l-4.5-4.5" />
    <path d="M20 9H9a5 5 0 0 0 0 10h3.5" />
  </Icon>
)

export const IconMask = () => (
  <Icon>
    <rect x="3.5" y="7" width="17" height="10" rx="2" fill="currentColor" fillOpacity="0.22" />
    <path d="M6.5 12h11" />
  </Icon>
)

export const IconCrop = () => (
  <Icon>
    <path d="M7 3.5V17h13.5" />
    <path d="M3.5 7H17v13.5" />
  </Icon>
)

export const IconRegionOcr = () => (
  <Icon>
    <path d="M4.5 8.5V5.5a1 1 0 0 1 1-1h3" />
    <path d="M15.5 4.5h3a1 1 0 0 1 1 1v3" />
    <path d="M4.5 15.5v3a1 1 0 0 0 1 1h3" />
    <path d="M15.5 19.5h3a1 1 0 0 0 1-1v-3" />
    <path d="M8.5 10h7" />
    <path d="M12 10v5" />
  </Icon>
)

export const IconCopyText = () => (
  <Icon>
    <rect x="8.5" y="7.5" width="11" height="12.5" rx="1.8" />
    <path d="M15.5 7.5V5.8A1.8 1.8 0 0 0 13.7 4H6.3A1.8 1.8 0 0 0 4.5 5.8v9.4A1.8 1.8 0 0 0 6.3 17h2.2" />
    <path d="M11.5 11.5h5" />
    <path d="M11.5 15h3.5" />
  </Icon>
)

export const IconHelp = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.5 9.5a2.5 2.5 0 0 1 4.6 1.3c0 1.4-2.1 1.8-2.1 3" />
    <circle cx="12" cy="16.8" r="0.6" fill="currentColor" />
  </Icon>
)

export const IconSidebar = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9 4.5v15" />
  </Icon>
)

export const IconCheckSquare = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="4" y="4" width="16" height="16" rx="2.5" />
    <path d="M8.5 12.2l2.3 2.3 4.7-5" />
  </Icon>
)

export const IconExport = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 15V4.5" />
    <path d="M8 8.5L12 4.5l4 4" />
    <path d="M4.5 14.5v3.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3.5" />
  </Icon>
)

export const IconPen = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M15.5 4.5l4 4L9 19H5v-4z" />
    <path d="M13 7l4 4" />
  </Icon>
)

export const IconHighlighter = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M9 11l-5 5v3h3l5-5" />
    <path d="M14 4l6 6-8 8-6-6 8-8z" />
    <path d="M4 20h16" />
  </Icon>
)

export const IconShapes = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3.5" y="11" width="9.5" height="9.5" rx="1.5" />
    <path d="M14 4.5h6v6" />
    <path d="M20 4.5l-7 7" />
  </Icon>
)

export const IconCheckCircle = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.5 12.3l2.4 2.4 4.8-5.2" />
  </Icon>
)

export const IconWatermark = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="4" y="3.5" width="16" height="17" rx="2" />
    <path d="M8 15.5l8-7" />
    <path d="M8.5 9.5h3" />
    <path d="M12.5 14.5h3" />
  </Icon>
)

export const IconHash = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M5 9h14" />
    <path d="M5 15h14" />
    <path d="M10 4.5L8.5 19.5" />
    <path d="M15.5 4.5L14 19.5" />
  </Icon>
)

export const IconSparkles = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 3.5l1.6 4.4 4.4 1.6-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6z" />
    <path d="M18 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
  </Icon>
)

export const IconScan = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M4.5 8.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3" />
    <path d="M15 4h3a1.5 1.5 0 0 1 1.5 1.5v3" />
    <path d="M4.5 15.5v3A1.5 1.5 0 0 0 6 20h3" />
    <path d="M15 20h3a1.5 1.5 0 0 0 1.5-1.5v-3" />
    <path d="M4.5 12h15" />
  </Icon>
)

export const IconSun = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2.2" />
    <path d="M12 18.8V21" />
    <path d="M5.6 5.6l1.6 1.6" />
    <path d="M16.8 16.8l1.6 1.6" />
    <path d="M3 12h2.2" />
    <path d="M18.8 12H21" />
    <path d="M5.6 18.4l1.6-1.6" />
    <path d="M16.8 7.2l1.6-1.6" />
  </Icon>
)

export const IconMoon = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z" />
  </Icon>
)

export const IconGlobe = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17" />
    <path d="M12 3.5a12.5 12.5 0 0 1 0 17" />
    <path d="M12 3.5a12.5 12.5 0 0 0 0 17" />
  </Icon>
)

export const IconScroll = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="6" y="3.5" width="12" height="7" rx="1.4" />
    <rect x="6" y="13.5" width="12" height="7" rx="1.4" />
  </Icon>
)

export const IconBookmark = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M6.5 4.5h11a1 1 0 0 1 1 1V20l-6.5-4-6.5 4V5.5a1 1 0 0 1 1-1z" />
  </Icon>
)

export const IconLock = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
    <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
  </Icon>
)

export const IconSplit = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="3.5" y="4.5" width="6.5" height="15" rx="1.4" />
    <rect x="14" y="4.5" width="6.5" height="15" rx="1.4" />
    <path d="M12 3.5v17" strokeDasharray="2 2.5" />
  </Icon>
)

export const IconSettings = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Icon>
)

export const IconCopy = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
  </Icon>
)

export const IconClock = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
)

export const IconLayersFront = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="1.6" />
    <path d="M15.5 8.5V5.5A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3" />
  </Icon>
)

export const IconLayersBack = ({ size = 18 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="4" y="4" width="11.5" height="11.5" rx="1.6" />
    <path d="M8.5 15.5v3A1.5 1.5 0 0 0 10 20h8.5a1.5 1.5 0 0 0 1.5-1.5V10a1.5 1.5 0 0 0-1.5-1.5h-3" />
  </Icon>
)
