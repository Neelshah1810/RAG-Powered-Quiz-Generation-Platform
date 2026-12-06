// Display helpers for files stored in Supabase Storage.

/**
 * Readable file name from a storage URL or key. Uploads are stored as
 * `<folder>/<12-hex>-<name>` (see backend storage_service.build_object_key),
 * so the unique prefix and any query string are dropped for display.
 */
export function displayFileName(urlOrKey: string, fallback = 'Attachment'): string {
  const last = urlOrKey.split('?')[0].split('/').pop() || ''
  let name = last
  try { name = decodeURIComponent(last) } catch { /* keep raw */ }
  name = name.replace(/^[0-9a-f]{12}-/, '')
  return name || fallback
}
