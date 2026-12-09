// Invalidation only: consumers must reload authenticated server data.
export const ACCOUNT_DATA_CHANGED = 'amida:account-data-changed'

export function notifyAccountDataChanged() {
  window.dispatchEvent(new Event(ACCOUNT_DATA_CHANGED))
}
