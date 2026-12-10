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

export const IconReorder = () => (
  <Icon>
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
