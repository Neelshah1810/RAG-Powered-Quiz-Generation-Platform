const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Must be called from a click. A browser may ask the person first, and some
 * embedded ones never answer, so do not wait for ever. Chrome can also refuse
 * for a few seconds after full screen was left, so keep trying for a while.
 */
export async function enterFullscreen(): Promise<void> {
  const start = performance.now()
  while (!document.fullscreenElement) {
    try {
      await Promise.race([
        document.documentElement.requestFullscreen({ navigationUI: 'hide' }),
        wait(20000).then(() => { throw new Error('timeout') }),
      ])
      return
    } catch {
      if (performance.now() - start > 7000) {
        throw new Error('Full screen could not be opened. Press the button again, allow it for this site, or use Chrome, Edge, Firefox or Safari on a computer.')
      }
      await wait(400)
    }
  }
}
