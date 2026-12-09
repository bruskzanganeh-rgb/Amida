function resolvePricePlan(priceId: string, env: Record<string, string | undefined>, includeLegacy: boolean): 'pro' | 'team' | null {
  const matches: ('pro' | 'team')[] = []
  if (includeLegacy && priceId && [env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID, env.STRIPE_TEAM_MAX_YEARLY_PRICE_ID].includes(priceId)) matches.push('team')
  for (const plan of ['pro', 'team'] as const) {
    if (includeLegacy && env[`STRIPE_${plan.toUpperCase()}_LEGACY_PRICE_IDS`]?.split(',').some(id => id.trim() === priceId && priceId)) matches.push(plan)
    for (const period of ['MONTHLY', 'YEARLY']) {
      const key = `STRIPE_${plan.toUpperCase()}_${period}_PRICE_ID`
      const configured = env[key] || env[`NEXT_PUBLIC_${key}`]
      if (configured && configured === priceId) matches.push(plan)
    }
  }
  return matches.length > 0 && matches.every(plan => plan === matches[0]) ? matches[0] : null
}

export function checkoutPlan(priceId: string, env: Record<string, string | undefined> = process.env) {
  return resolvePricePlan(priceId, env, false)
}

export function subscriptionPlan(priceId: string, env: Record<string, string | undefined> = process.env) {
  return resolvePricePlan(priceId, env, true)
}

/** Quote today's price for the same Business tier and billing interval. */
export function businessRestartPrice(previousPrice: string, interval: 'month' | 'year', env: Record<string, string | undefined> = process.env) {
  if (subscriptionPlan(previousPrice, env) !== 'team') return null
  if ([env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID, env.STRIPE_TEAM_MAX_YEARLY_PRICE_ID].includes(previousPrice)) {
    return (interval === 'month' ? env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID : env.STRIPE_TEAM_MAX_YEARLY_PRICE_ID) || null
  }
  const key = interval === 'month' ? 'STRIPE_TEAM_MONTHLY_PRICE_ID' : 'STRIPE_TEAM_YEARLY_PRICE_ID'
  return env[key] || env[`NEXT_PUBLIC_${key}`] || null
}
