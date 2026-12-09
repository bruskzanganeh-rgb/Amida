import { getRateServer, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { updateExpenseSchema } from '@/lib/schemas/expense'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json()

    const parsed = updateExpenseSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid data', details: parsed.error.flatten().fieldErrors }, { status: 400 })
    }

    // Bygg uppdateringsobjekt med endast definierade fält
    const updateData: Record<string, unknown> = {}
    const {
      date,
      supplier,
      amount,
      currency,
      amount_base,
      category,
      notes,
      gig_id,
      is_private,
      sent_to_accountant_at,
    } = parsed.data

    if (date !== undefined) updateData.date = date
    if (supplier !== undefined) updateData.supplier = supplier
    if (amount !== undefined) updateData.amount = amount
    if (currency !== undefined) updateData.currency = currency
    if (amount !== undefined || currency !== undefined || date !== undefined || amount_base !== undefined) {
      const { data: current, error: readError } = await supabase.from('expenses')
        .select('amount,currency,date,company_id').eq('id', id).single()
      if (readError || !current) return NextResponse.json({ error: 'Expense could not be loaded' }, { status: 404 })
      const conversionChanged = (amount !== undefined && amount !== current.amount) ||
        (currency !== undefined && currency !== current.currency) || (date !== undefined && date !== current.date)
      if (conversionChanged) {
        const { data: company, error: companyError } = await supabase.from('companies')
          .select('base_currency').eq('id', current.company_id!).single()
        const base = company?.base_currency as SupportedCurrency
        const nextCurrency = (currency ?? current.currency) as SupportedCurrency
        const nextAmount = amount ?? current.amount
        const nextDate = date ?? current.date
        if (companyError || !SUPPORTED_CURRENCIES.includes(base)) {
          return NextResponse.json({ error: 'Company currency could not be verified' }, { status: 503 })
        }
        if (!SUPPORTED_CURRENCIES.includes(nextCurrency) || !Number.isFinite(nextAmount)) {
          return NextResponse.json({ error: 'Invalid currency or amount' }, { status: 400 })
        }
        try {
          const rate = await getRateServer(nextCurrency, base, nextDate)
          const converted = Math.round(nextAmount * rate * 100) / 100
          if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(converted)) throw new Error('Invalid conversion')
          updateData.amount_base = converted
        } catch {
          return NextResponse.json({ error: 'Currency conversion unavailable. Nothing was changed; please retry.' }, { status: 503 })
        }
      }
    }
    if (category !== undefined) updateData.category = category
    if (notes !== undefined) updateData.notes = notes || null
    if (gig_id !== undefined) updateData.gig_id = gig_id || null
    if (is_private !== undefined) updateData.is_private = is_private
    if (sent_to_accountant_at !== undefined) updateData.sent_to_accountant_at = sent_to_accountant_at

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const { data: expense, error } = await supabase
      .from('expenses')
      .update(updateData)
      .eq('id', id)
      .select('*, gig:gigs(id, project_name, date, client:clients(name))')
      .single()

    if (error) {
      console.error('Update expense error:', error)
      return NextResponse.json({ error: 'Could not update expense' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      expense,
    })
  } catch (error) {
    console.error('Expense PATCH error:', error)
    return NextResponse.json({ error: 'Could not update expense' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    // Expenses are shared within a company; RLS scopes to the caller's company,
    // so don't also filter by user_id or a member can't delete a colleague's.
    const { error } = await supabase.from('expenses').delete().eq('id', id)

    if (error) {
      console.error('Delete expense error:', error)
      return NextResponse.json({ error: 'Could not delete expense' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
    })
  } catch (error) {
    console.error('Expense DELETE error:', error)
    return NextResponse.json({ error: 'Could not delete expense' }, { status: 500 })
  }
}
