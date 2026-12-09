import { readJsonSafe } from '@/lib/http'
import type { AuthSetupData } from '@/lib/schemas/auth'

// A successful HTTP response alone is not proof that account setup completed.
export async function completeSignupSetup(payload: AuthSetupData): Promise<void> {
  const response = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const result = await readJsonSafe<{ ok?: boolean }>(response)
  if (!response.ok || result?.ok !== true) throw new Error('Account setup incomplete')
}
