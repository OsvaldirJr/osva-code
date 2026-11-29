import { useId } from 'react'

export interface BrandIconProps {
  size?: number
  variant?: 'squircle' | 'glyph' | 'mono'
  className?: string
}

/**
 * Ícone oficial do OsvaCode — "Elo Aberto (OC)":
 * - Anel aberto em O/C representando código aberto (Open Source) e as iniciais do projeto
 * - 3 nós conectados representando a comunidade, modelos próprios e ecossistema MCP
 * - Chevron `>` projetando código livre para fora + centelha central de IA humanizada
 */
export function BrandIcon({
  size = 24,
  variant = 'squircle',
  className
}: BrandIconProps): JSX.Element {
  const uid = useId().replace(/:/g, '')

  if (variant === 'mono') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="200 260 600 504"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <path
          d="M 613.75 343.37 A 214 214 0 1 0 613.75 680.63"
          stroke="currentColor"
          strokeWidth="62"
          strokeLinecap="round"
        />
        <circle cx="613.75" cy="343.37" r="42" fill="currentColor" />
        <circle cx="613.75" cy="680.63" r="42" fill="currentColor" />
        <circle cx="268" cy="512" r="46" fill="currentColor" />
        <path
          d="M 636 430 L 748 512 L 636 594"
          stroke="currentColor"
          strokeWidth="56"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 478 434 Q 478 512 556 512 Q 478 512 478 590 Q 478 512 400 512 Q 478 512 478 434 Z"
          fill="currentColor"
        />
      </svg>
    )
  }

  if (variant === 'glyph') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="216 286 560 452"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`oc-ring-${uid}`} x1="268" y1="298" x2="620" y2="726" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#aebcff" />
            <stop offset="100%" stopColor="#5d6ef2" />
          </linearGradient>
          <linearGradient id={`oc-mint-${uid}`} x1="632" y1="430" x2="740" y2="594" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7cfabd" />
            <stop offset="100%" stopColor="#3dd68c" />
          </linearGradient>
        </defs>
        <path
          d="M 613.75 343.37 A 214 214 0 1 0 613.75 680.63"
          stroke={`url(#oc-ring-${uid})`}
          strokeWidth="56"
          strokeLinecap="round"
        />
        <circle cx="613.75" cy="343.37" r="38" fill="#b4c2ff" />
        <circle cx="613.75" cy="680.63" r="38" fill="#5d6ef2" />
        <circle cx="268" cy="512" r="41" fill="#72f8b8" />
        <path
          d="M 632 430 L 740 512 L 632 594"
          stroke={`url(#oc-mint-${uid})`}
          strokeWidth="50"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 478 436 Q 478 512 554 512 Q 478 512 478 588 Q 478 512 402 512 Q 478 512 478 436 Z"
          fill="#eef1f6"
          stroke="#eef1f6"
          strokeWidth="10"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="100 100 824 824"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`oc-clip-${uid}`}>
          <rect x="100" y="100" width="824" height="824" rx="196" />
        </clipPath>
        <linearGradient id={`oc-bg-${uid}`} x1="512" y1="100" x2="512" y2="924" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#181f36" />
          <stop offset="100%" stopColor="#090b12" />
        </linearGradient>
        <radialGradient id={`oc-glow-${uid}`} cx="360" cy="240" r="600" fx="360" fy="240" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6374f7" stopOpacity="0.4" />
          <stop offset="60%" stopColor="#5d6ef2" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#5d6ef2" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`oc-mglow-${uid}`} cx="685" cy="512" r="340" fx="685" fy="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3dd68c" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#3dd68c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`oc-bdr-${uid}`} x1="512" y1="100" x2="512" y2="924" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.05" />
        </linearGradient>
        <linearGradient id={`oc-ring-${uid}`} x1="268" y1="298" x2="620" y2="726" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b4c2ff" />
          <stop offset="100%" stopColor="#5d6ef2" />
        </linearGradient>
        <linearGradient id={`oc-mint-${uid}`} x1="632" y1="430" x2="740" y2="594" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7cfabd" />
          <stop offset="100%" stopColor="#3dd68c" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#oc-clip-${uid})`}>
        <rect x="100" y="100" width="824" height="824" fill={`url(#oc-bg-${uid})`} />
        <rect x="100" y="100" width="824" height="824" fill={`url(#oc-glow-${uid})`} />
        <rect x="100" y="100" width="824" height="824" fill={`url(#oc-mglow-${uid})`} />
        <rect x="100" y="100" width="824" height="824" rx="196" stroke={`url(#oc-bdr-${uid})`} strokeWidth="18" />
      </g>

      <path
        d="M 613.75 343.37 A 214 214 0 1 0 613.75 680.63"
        stroke={`url(#oc-ring-${uid})`}
        strokeWidth="58"
        strokeLinecap="round"
      />
      <circle cx="613.75" cy="343.37" r="40" fill="#b4c2ff" />
      <circle cx="613.75" cy="680.63" r="40" fill="#5d6ef2" />
      <circle cx="268" cy="512" r="43" fill="#72f8b8" />
      <path
        d="M 632 430 L 742 512 L 632 594"
        stroke={`url(#oc-mint-${uid})`}
        strokeWidth="52"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 478 434 Q 478 512 556 512 Q 478 512 478 590 Q 478 512 400 512 Q 478 512 478 434 Z"
        fill="#eef1f6"
        stroke="#eef1f6"
        strokeWidth="12"
        strokeLinejoin="round"
      />
    </svg>
  )
}
