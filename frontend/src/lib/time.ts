import { format } from 'date-fns'

export const when = (iso?: string | null) => (iso ? format(new Date(iso), 'd MMM yyyy, h:mm a') : '–')
export const clock = (iso?: string | null) => (iso ? format(new Date(iso), 'h:mm a') : '–')

/** ISO → the value a datetime-local input wants, in the viewer's timezone. */
export const toLocalInput = (iso: string | Date) => format(new Date(iso), "yyyy-MM-dd'T'HH:mm")

export function hms(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
  return (parts[0] ? parts : parts.slice(1)).map(n => String(n).padStart(2, '0')).join(':')
}
