'use client'

import { useState, useEffect } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Building2, Edit, Trash2, Search, Upload, Archive, ArchiveRestore, Ellipsis } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CreateClientDialog } from '@/components/clients/create-client-dialog'
import { ImportClientsDialog } from '@/components/clients/import-clients-dialog'
import { EditClientDialog } from '@/components/clients/edit-client-dialog'
import { TableSkeleton } from '@/components/skeletons/table-skeleton'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { invoiceNetTotals } from '@/lib/currency/invoice-net-totals'
import styles from './client-toolbar.module.css'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'

type Client = {
  archived_at: string | null
  id: string
  name: string
  org_number: string | null
  client_code: string | null
  email: string | null
  address: string | null
  payment_terms: number
  reference_person: string | null
  notes: string | null
  invoice_language: string | null
  country_code: string | null
  vat_number: string | null
  created_at: string
  invoices: { subtotal: number; exchange_rate: number | null; currency: string | null }[]
}

export default function ClientsPage() {
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)

  useEffect(() => {
    const handler = () => setShowCreateDialog(true)
    window.addEventListener('create-client', handler)
    return () => window.removeEventListener('create-client', handler)
  }, [])
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [clientToDelete, setClientToDelete] = useState<string | null>(null)
  const [clientStatus, setClientStatus] = useState('active')
  const [archiveTarget, setArchiveTarget] = useState<Client | null>(null)
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const { mutate: mutateCache } = useSWRConfig()
  const [searchQuery, setSearchQuery] = useState('')
  const router = useRouter()
  const supabase = createClient()
  const t = useTranslations('client')
  const tc = useTranslations('common')
  const { code: baseCurrency } = useBaseCurrency()
  const formatLocale = useFormatLocale()

  const {
    data: clients = [],
    isLoading: loading,
    mutate,
  } = useSWR<Client[]>(
    'clients-with-invoices',
    async () => {
      const { data, error } = await supabase
        .from('clients')
        .select(
          `
          *,
          invoices(subtotal, exchange_rate, currency)
        `,
        )
        .order('name')
      if (error) throw error
      return (data || []) as unknown as Client[]
    },
    { revalidateOnFocus: true, dedupingInterval: 10_000 },
  )

  async function setArchived(client: Client, archived: boolean) {
    if (archivingId) return
    setArchivingId(client.id)
    try {
      const { data, error } = await supabase
        .from('clients')
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq('id', client.id)
        .select('id,archived_at')
        .single()
      if (error) throw error
      await mutate(
        (current) => current?.map((row) => (row.id === client.id ? { ...row, archived_at: data.archived_at } : row)),
        { revalidate: false },
      )
      void Promise.allSettled([mutate(), mutateCache('clients-for-invoices'), mutateCache('clients')])
      toast.success(t(archived ? 'archivedSuccess' : 'restoredSuccess'))
    } catch {
      toast.error(t('archiveFailed'))
    } finally {
      setArchivingId(null)
    }
  }
  function toggleArchive(client: Client) {
    if (client.archived_at) void setArchived(client, false)
    else setArchiveTarget(client)
  }

  function archiveAction(client: Client) {
    const archived = !!client.archived_at
    return (
      <Button
        variant="ghost"
        size="sm"
        className="min-h-[44px] sm:min-h-8"
        disabled={!!archivingId}
        aria-label={`${t(archived ? 'restoreClient' : 'archiveClient')} ${client.name}`}
        onClick={() => toggleArchive(client)}
      >
        {archived ? <ArchiveRestore className="size-4 mr-1" /> : <Archive className="size-4 mr-1" />}
        {t(archived ? 'restoreAction' : 'archiveAction')}
      </Button>
    )
  }

  function confirmDelete(id: string) {
    setClientToDelete(id)
    setDeleteConfirmOpen(true)
  }

  async function handleDelete(id: string) {
    const { error } = await supabase.from('clients').delete().eq('id', id)

    if (error) {
      console.error('Error deleting client:', error)
      toast.error(t('couldNotDeleteClient'))
    } else {
      mutate()
    }
  }

  const filteredClients = clients.filter((c) => {
    if (clientStatus === 'active' && c.archived_at) return false
    if (clientStatus === 'archived' && !c.archived_at) return false
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    return (
      c.name.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.org_number || '').toLowerCase().includes(q) ||
      (c.reference_person || '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-6">
      <div className={`flex flex-wrap items-center gap-2 ${styles.toolbar}`}>
        <Select value={clientStatus} onValueChange={setClientStatus}>
          <SelectTrigger aria-label={t('clientStatus')} className="w-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="active">
              {t('activeClients')} ({clients.filter((c) => !c.archived_at).length})
            </SelectItem>
            <SelectItem value="archived">
              {t('archivedClients')} ({clients.filter((c) => c.archived_at).length})
            </SelectItem>
            <SelectItem value="all">
              {t('allClientStates')} ({clients.length})
            </SelectItem>
          </SelectContent>
        </Select>
        <div className="relative flex-1 max-w-[280px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder={tc('search') + '...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8 text-sm"
          />
        </div>
        <Button variant="outline" size="sm" onClick={() => setShowImportDialog(true)}>
          <Upload className="h-3.5 w-3.5 mr-1.5" />
          {t('importClients')}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="h-5 w-5" />
            {t('allClients', { count: filteredClients.length })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton columns={5} rows={5} />
          ) : clients.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Building2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{t('noClientsYet')}</p>
              <p className="text-sm">{t('noClientsHint')}</p>
            </div>
          ) : filteredClients.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Building2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{tc('noResults')}</p>
            </div>
          ) : (
            <>
              {/* Mobile card view */}
              <div className="lg:hidden space-y-2">
                {filteredClients.map((client) => {
                  const invoiceCount = client.invoices?.length || 0
                  const totals = invoiceNetTotals(client.invoices || [], baseCurrency)
                  const totalLabel =
                    totals
                      .map(
                        ({ amount, currency }) =>
                          `${amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })}\u00a0${currency || '—'}`,
                      )
                      .join(' · ') || '—'
                  return (
                    <div key={client.id} className="p-3 rounded-lg border bg-card">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href={`/clients/${client.id}`}
                          aria-label={client.name}
                          className="flex min-h-11 min-w-0 flex-1 flex-col justify-center break-words hover:text-primary"
                        >
                          <span className="font-medium text-sm">{client.name}</span>
                          <span className="text-xs text-muted-foreground mt-0.5">
                            {t('invoiceQuantity', { count: invoiceCount })} · {totalLabel}
                          </span>
                        </Link>
                        <Sheet>
                          <SheetTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-11 shrink-0"
                              aria-label={`${t('actionsColumn')} · ${client.name}`}
                            >
                              <Ellipsis />
                            </Button>
                          </SheetTrigger>
                          <SheetContent
                            side="bottom"
                            aria-describedby={undefined}
                            className="gap-1 rounded-t-xl px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
                            onCloseAutoFocus={(event) => {
                              if (
                                document.querySelector(
                                  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
                                )
                              )
                                event.preventDefault()
                            }}
                          >
                            <SheetTitle className="mb-2 pr-8 break-words">{client.name}</SheetTitle>
                            <SheetClose asChild>
                              <Button
                                variant="ghost"
                                className="min-h-11 justify-start"
                                onClick={() => setEditingClient(client)}
                              >
                                <Edit />
                                {tc('edit')}
                              </Button>
                            </SheetClose>
                            <SheetClose asChild>
                              <Button
                                variant="ghost"
                                className="min-h-11 justify-start"
                                disabled={!!archivingId}
                                onClick={() => toggleArchive(client)}
                              >
                                {client.archived_at ? <ArchiveRestore /> : <Archive />}
                                {t(client.archived_at ? 'restoreAction' : 'archiveAction')}
                              </Button>
                            </SheetClose>
                            <SheetClose asChild>
                              <Button
                                variant="ghost"
                                className="min-h-11 justify-start text-destructive"
                                onClick={() => confirmDelete(client.id)}
                              >
                                <Trash2 />
                                {tc('delete')}
                              </Button>
                            </SheetClose>
                          </SheetContent>
                        </Sheet>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Desktop table view */}
              <div className="hidden lg:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('name')}</TableHead>
                      <TableHead className="text-right">{t('invoicesColumn')}</TableHead>
                      <TableHead className="text-right">{t('invoicedColumn')}</TableHead>
                      <TableHead>{t('orgNumber')}</TableHead>
                      <TableHead>{t('paymentTerms')}</TableHead>
                      <TableHead className="text-right">{t('actionsColumn')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredClients.map((client) => {
                      const invoiceCount = client.invoices?.length || 0
                      const totals = invoiceNetTotals(client.invoices || [], baseCurrency)
                      const totalLabel =
                        totals
                          .map(
                            ({ amount, currency }) =>
                              `${amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })}\u00a0${currency || '—'}`,
                          )
                          .join(' · ') || '—'

                      return (
                        <TableRow
                          key={client.id}
                          className="cursor-pointer hover:bg-muted/50"
                          onClick={() => router.push(`/clients/${client.id}`)}
                        >
                          <TableCell className="font-medium">
                            <Link
                              href={`/clients/${client.id}`}
                              className="hover:text-primary hover:underline"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {client.name}
                            </Link>
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="text-sm font-medium">{invoiceCount}</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="text-sm font-medium">{totalLabel}</span>
                          </TableCell>
                          <TableCell>
                            <span className="text-sm text-muted-foreground">{client.org_number || '-'}</span>
                          </TableCell>
                          <TableCell>
                            <span className="text-sm">
                              {client.payment_terms} {tc('days')}
                            </span>
                          </TableCell>
                          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={tc('edit')}
                                title={tc('edit')}
                                onClick={() => setEditingClient(client)}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                              {archiveAction(client)}
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={tc('delete')}
                                title={tc('delete')}
                                onClick={() => confirmDelete(client.id)}
                              >
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null)
        }}
        title={t('archiveClient')}
        description={t('archiveDescription')}
        confirmLabel={t('archiveAction')}
        confirmDisabled={!!archivingId}
        onConfirm={() => {
          if (archiveTarget) void setArchived(archiveTarget, true)
        }}
      />
      <CreateClientDialog open={showCreateDialog} onOpenChange={setShowCreateDialog} onSuccess={() => mutate()} />

      <ImportClientsDialog open={showImportDialog} onOpenChange={setShowImportDialog} onSuccess={() => mutate()} />

      <EditClientDialog
        client={editingClient}
        open={editingClient !== null}
        onOpenChange={(open) => !open && setEditingClient(null)}
        onSuccess={() => mutate()}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={(open) => {
          setDeleteConfirmOpen(open)
          if (!open) setClientToDelete(null)
        }}
        title={t('deleteClient')}
        description={t('deleteConfirm')}
        confirmLabel={tc('delete')}
        variant="destructive"
        onConfirm={() => {
          if (clientToDelete) {
            handleDelete(clientToDelete)
          }
          setDeleteConfirmOpen(false)
          setClientToDelete(null)
        }}
      />
    </div>
  )
}
