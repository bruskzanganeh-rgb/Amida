'use client'

import styles from './register-table.module.css'
import { useEffect, useState } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { confirmedWrite } from '@/lib/confirmed-write'
import useSWR from 'swr'
import { useCompany } from '@/lib/hooks/use-company'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Tag, Edit, Trash2 } from 'lucide-react'
import { CreateGigTypeDialog } from '@/components/gig-types/create-gig-type-dialog'
import { EditGigTypeDialog } from '@/components/gig-types/edit-gig-type-dialog'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

type GigType = {
  id: string
  name: string
  name_en: string | null
  vat_rate: number
  color: string | null
  default_description: string | null
  is_default: boolean | null
}

export default function GigTypesPage() {
  const tc = useTranslations('common')
  const tGigTypes = useTranslations('gigTypes')
  const locale = useLocale()

  const [showCreateDialog, setShowCreateDialog] = useState(false)

  useEffect(() => {
    const handler = () => setShowCreateDialog(true)
    window.addEventListener('create-gig-type', handler)
    return () => window.removeEventListener('create-gig-type', handler)
  }, [])
  const [selectedGigType, setSelectedGigType] = useState<GigType | null>(null)
  const [showEditDialog, setShowEditDialog] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [gigTypeToDelete, setGigTypeToDelete] = useState<string | null>(null)
  const supabase = createClient()

  const { userId, companyId } = useCompany()
  const { data: gigTypes = [], isLoading: loading, error: loadError, mutate } = useSWR<GigType[]>(
    userId && companyId ? ['gig-types', userId, companyId] : null,
    async () => {
      const { data, error } = await supabase.from('gig_types').select('*').order('name')
      if (error) throw error
      return data || []
    },
  )

  function confirmDelete(id: string) {
    setGigTypeToDelete(id)
    setDeleteConfirmOpen(true)
  }

  async function handleDelete(id: string) {
    const saved = await confirmedWrite(() => supabase.from('gig_types').delete().eq('id', id).select('id').single(), 'id', id)

    if (!saved) {
      toast.error(tGigTypes('deleteError'))
    } else {
      mutate()
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tag className="h-5 w-5" />
            {tGigTypes('allGigTypes', { count: gigTypes.length })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loadError ? (
            <div role="alert" className="space-y-2 py-4"><p>{tGigTypes('loadError')}</p><Button variant="outline" onClick={() => mutate()}>{tc('retry')}</Button></div>
          ) : loading || !userId || !companyId ? (
            <div className="text-center py-8 text-muted-foreground">{tc('loading')}</div>
          ) : (
            <Table className={styles.registerTable} data-register="types">
              <TableHeader>
                <TableRow>
                  <TableHead>{tGigTypes('name')}</TableHead>
                  {locale !== 'en' && <TableHead>{tGigTypes('nameEn')}</TableHead>}
                  <TableHead>{tGigTypes('vatRate')}</TableHead>
                  <TableHead>{tGigTypes('color')}</TableHead>
                  <TableHead className="text-right">{tGigTypes('actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {gigTypes.map((type) => (
                  <TableRow key={type.id}>
                    <TableCell data-field="name" className="font-medium">{type.name}</TableCell>
                    {locale !== 'en' && (
                      <TableCell data-field="translation">
                        <span className={styles.mobileLabel}>{tGigTypes('nameEn')}: </span>
                        <span className="text-sm text-muted-foreground">{type.name_en || '-'}</span>
                      </TableCell>
                    )}
                    <TableCell data-field="vat">
                      <span className={styles.mobileLabel}>{tGigTypes('vatRate')}: </span>
                      <Badge variant="outline">{type.vat_rate}%</Badge>
                    </TableCell>
                    <TableCell data-field="color">
                      <span className={styles.mobileLabel}>{tGigTypes('color')}: </span>
                      <div className="w-4 h-4 rounded" style={{ backgroundColor: type.color || '#808080' }} />
                    </TableCell>
                    <TableCell data-field="actions" className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={tc('edit')}
                          onClick={() => {
                            setSelectedGigType(type)
                            setShowEditDialog(true)
                          }}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label={tc('delete')} onClick={() => confirmDelete(type.id)}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <CreateGigTypeDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        onSuccess={() => mutate()}
      />

      <EditGigTypeDialog
        gigType={selectedGigType}
        open={showEditDialog}
        onOpenChange={(open) => {
          setShowEditDialog(open)
          if (!open) setSelectedGigType(null)
        }}
        onSuccess={() => mutate()}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={(open) => {
          setDeleteConfirmOpen(open)
          if (!open) setGigTypeToDelete(null)
        }}
        title={tGigTypes('deleteTitle')}
        description={tGigTypes('deleteDescription')}
        confirmLabel={tc('delete')}
        variant="destructive"
        onConfirm={() => {
          if (gigTypeToDelete) {
            handleDelete(gigTypeToDelete)
          }
          setDeleteConfirmOpen(false)
          setGigTypeToDelete(null)
        }}
      />
    </div>
  )
}
