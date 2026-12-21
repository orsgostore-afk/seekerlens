import { formatError } from '@/utils/format-error'
import { showToast } from '@/utils/notify'

export function showError(title: string, error: unknown) {
  showToast(`${title}: ${formatError(error)}`, true)
}
