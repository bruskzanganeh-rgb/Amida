/** A missing row or interrupted response never proves a successful mutation. */
export async function confirmedWrite(
  operation: () => PromiseLike<{data: unknown; error: unknown}>,
  key: string,
  expectedId: string,
): Promise<boolean> {
  try {
    const {data,error} = await operation()
    return !error && typeof data === 'object' && data !== null
      && !Array.isArray(data) && (data as Record<string,unknown>)[key] === expectedId
  } catch {
    return false
  }
}
