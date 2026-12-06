// A person's picture: their chosen built-in avatar, else their initials.
import type { CSSProperties } from 'react'
import { findPreset, type AvatarPreset } from '@/lib/avatarPresets'

export function PresetArt({ preset, size }: { preset: AvatarPreset; size: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={preset.label} style={{ display: 'block' }}>
      <circle cx="32" cy="32" r="32" fill={preset.bg} />
      {preset.art}
    </svg>
  )
}

interface Props {
  avatarUrl?: string | null
  fallback: string
  size: number
  fontSize?: number
  background?: string
  style?: CSSProperties
}

export default function UserAvatar({ avatarUrl, fallback, size, fontSize, background, style }: Props) {
  const preset = findPreset(avatarUrl)
  return (
    <span
      className="avatar"
      style={{
        width: size, height: size, fontSize: fontSize ?? Math.round(size * 0.38),
        background: preset ? preset.bg : background, overflow: 'hidden', ...style,
      }}
    >
      {preset ? <PresetArt preset={preset} size={size} /> : fallback}
    </span>
  )
}
