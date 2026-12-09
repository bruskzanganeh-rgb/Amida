export type SupplierData = {
  category: string
  currency: string
  count: number
}

export type SupplierMapping = Record<string, SupplierData>

// Normalisera leverantörsnamn för bättre matchning
export function normalizeSupplier(supplier: string): string {
  return (
    supplier
      .toLowerCase()
      .trim()
      // Ta bort vanliga suffix
      .replace(/,?\s*(pbc|inc|ab|ltd|gmbh|as|oy|corp|llc)\.?$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

// Exportera för användning i import-sidan
export function findBestMatch(supplierName: string, mapping: SupplierMapping): SupplierData | null {
  const normalized = normalizeSupplier(supplierName)

  // Exakt match
  if (mapping[normalized]) {
    return mapping[normalized]
  }

  // Partiell match (leverantörsnamnet innehåller eller ingår i känd leverantör)
  for (const [knownSupplier, data] of Object.entries(mapping)) {
    if (normalized.includes(knownSupplier) || knownSupplier.includes(normalized)) {
      return data
    }
  }

  return null
}
