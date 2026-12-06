// ============================================================
// Academix AI — Friendly greeting helpers for the dashboards
// ============================================================

/** "Good morning" / "Good afternoon" / "Good evening" for the local time. */
export function timeOfDayGreeting(now = new Date()): string {
  const h = now.getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

const TITLES = /^(prof|dr|mr|mrs|ms|miss|sir|madam)\.?$/i

/**
 * How to address someone: first name, but keep an honorific with the surname
 * ("Prof. Alan Turing" -> "Prof. Turing") instead of greeting them as "Prof.".
 */
export function addressName(fullName?: string | null, fallback = 'there'): string {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return fallback
  if (TITLES.test(parts[0]) && parts.length > 1) return `${parts[0]} ${parts[parts.length - 1]}`
  return parts[0]
}
