// ============================================================
// Academix AI — SESTECH institute logo
// ============================================================
// 224px: sharp at the largest on-screen size (110px on 2x displays), ~4x
// smaller than the 447px original.
export const LOGO_SRC = '/sestech-logo-224.png'

export default function BrandLogo({ size = 40, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <img
      src={LOGO_SRC}
      alt="SESTECH — School of Emerging Science and Technology"
      width={size}
      height={size}
      decoding="async"
      style={{ borderRadius: '50%', objectFit: 'contain', background: '#fff', flexShrink: 0, ...style }}
    />
  )
}
