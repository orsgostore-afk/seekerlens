export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'granted') return true
    const perm = await Notification.requestPermission()
    return perm === 'granted'
  }
  return false
}

export async function sendLocalAlert(title: string, body: string) {
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    new Notification(title, { body })
  }
}

export function usePriceAlertWatcher(_onOpenToken: (mint: string) => void) {
  // Native mobile background watcher runs on Android; web preview keeps zero background timers.
}
