import { useEffect } from 'react'
import { tr } from './i18n'

export function useWakeLock(enabled: boolean, warn: (message: string) => void) {
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return
    let lock: WakeLockSentinel | undefined
    let version = 0
    let warned = false
    async function change() {
      const req = ++version
      if (document.visibilityState !== 'visible') {
        void lock?.release().catch(() => {})
        lock = undefined
        return
      }
      if (lock && !lock.released) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (req === version) lock = next
        else void next.release().catch(() => {})
      } catch {
        if (req === version && !warned) {
          warned = true
          warn(tr('系统未允许屏幕常亮，任务状态不受影响。'))
        }
      }
    }
    void change()
    document.addEventListener('visibilitychange', change)
    return () => {
      version++
      document.removeEventListener('visibilitychange', change)
      void lock?.release().catch(() => {})
    }
  }, [enabled])
}
