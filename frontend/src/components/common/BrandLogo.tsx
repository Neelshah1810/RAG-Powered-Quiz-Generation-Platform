// ============================================================
// Academix AI — SESTECH institute logo
// ============================================================
export const LOGO_SRC = '/sestech-logo.png'

export default function BrandLogo({ size = 40, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <img
      src={LOGO_SRC}
      alt="SESTECH — School of Emerging Science and Technology"
      width={size}
      height={size}
      style={{ borderRadius: '50%', objectFit: 'contain', background: '#fff', flexShrink: 0, ...style }}
    />
  )
}
