'use client'

import { OwnerHandover } from './owner-handover'
import { PlanStatus } from '@/components/subscription/plan-status'
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Users, Copy, Check, Loader2, UserPlus, Crown, Trash2, Pencil, Clock, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useTranslations } from 'next-intl'
import { useCompany } from '@/lib/hooks/use-company'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { createClient } from '@/lib/supabase/client'
import { readJsonSafe } from '@/lib/http'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { confirmedWrite } from '@/lib/confirmed-write'

export function TeamSettings() {
  const t = useTranslations('team')
  const tc = useTranslations('common')
  const { userId, company, companyId, isOwner, members, mutate, loading: companyLoading, error: companyError } = useCompany()
  const { isTeam, loading: planLoading, loadError, refresh: refreshPlan } = useSubscription()
  const scopeKey = `${userId || ''}:${companyId || ''}:${isOwner}`
  const scope = useMemo(() => ({ key: scopeKey }), [scopeKey])
  const scopeRef = useRef(scope)
  useLayoutEffect(() => { scopeRef.current = scope }, [scope])
  const [createdInvite, setCreatedInvite] = useState<{ id: string; url: string; scope: { key: string } } | null>(null)
  const inviteUrl = createdInvite?.scope === scope ? createdInvite.url : ''
  const creatingScope = useRef<{ key: string } | null>(null)
  const [inviteEmail, setInviteEmail] = useState('')
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null)
  const { showOnlyMine: showOnlyMyData, toggleShowOnlyMine: handleToggleShowOnlyMyData, loaded: filterLoaded, loadError: filterError, saving: filterSaving, retry: retryFilter } = useGigFilter()
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [pendingInvites, setPendingInvites] = useState<
    {
      id: string
      invited_email: string | null
      created_at: string | null
      expires_at: string | null
      used_by: string | null
    }[]
  >([])
  const [invitesError, setInvitesError] = useState(false)
  const [invitesLoading, setInvitesLoading] = useState(false)
  const [invitesRefresh, setInvitesRefresh] = useState(0)
  const [revokeInviteId, setRevokeInviteId] = useState<string | null>(null)
  const supabase = createClient()


  useEffect(() => {
    let cancelled = false
    setPendingInvites([])
    setInvitesError(false)
    setInvitesLoading(Boolean(companyId && isOwner))
    if (!companyId || !isOwner) return () => { cancelled = true }
    Promise.resolve(supabase
      .from('company_invitations')
      .select('id, invited_email, created_at, expires_at, used_by')
      .eq('company_id', companyId)
      .is('used_by', null)
      .order('created_at', { ascending: false }))
      .then(({ data, error }) => {
        if (error || !data) throw new Error('Invitations unavailable')
        if (!cancelled) setPendingInvites(data)
      })
      .catch(() => { if (!cancelled) setInvitesError(true) })
      .finally(() => { if (!cancelled) setInvitesLoading(false) })
    return () => { cancelled = true }
  }, [userId, companyId, isOwner, supabase, invitesRefresh])

  useEffect(() => {
    setCreatedInvite(null)
    setInviteEmail('')
    setCopied(false)
    setCreating(false)
  }, [scopeKey])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  function timeAgo(dateStr: string) {
    const diff = now - new Date(dateStr).getTime()
    const minutes = Math.floor(diff / 60000)
    if (minutes < 60) return `${minutes}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours}h`
    const days = Math.floor(hours / 24)
    return `${days}d`
  }

  function timeUntil(dateStr: string) {
    const diff = new Date(dateStr).getTime() - now
    if (diff <= 0) return '0d'
    const hours = Math.floor(diff / 3600000)
    if (hours < 24) return `${hours}h`
    const days = Math.floor(hours / 24)
    return `${days}d`
  }

  async function handleRevokeInvite(inviteId: string) {
    const requestScope = scopeRef.current
    const saved = await confirmedWrite(() => supabase.from('company_invitations').delete().eq('id', inviteId).select('id').single(), 'id', inviteId)
    if (scopeRef.current !== requestScope) return
    if (!saved) {
      toast.error(t('revokeError'))
    } else {
      setPendingInvites((prev) => prev.filter((i) => i.id !== inviteId))
      setCreatedInvite(prev => prev?.id === inviteId ? null : prev)
      setCopied(false)
      toast.success(t('inviteRevoked'))
    }
  }

  async function handleCreateInvite() {
    const requestScope = scopeRef.current
    if (!isOwner || !userId || !companyId || creatingScope.current === requestScope) return
    creatingScope.current = requestScope
    const sentEmail = inviteEmail
    setCreating(true)
    try {
      const res = await fetch('/api/invitations/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: sentEmail || undefined }),
      })

      const data = await readJsonSafe<{ error?: string; code?: string; id: string; url: string; emailSent?: boolean }>(res)
      if (scopeRef.current !== requestScope) return
      if (!res.ok) {
        toast.error(data?.code === 'team_capacity_reached' ? t('teamCapacityReached') : data?.error || t('inviteError'))
        return
      }
      if (!data || typeof data.id !== 'string' || !data.id || typeof data.url !== 'string' || !data.url) {
        toast.error(t('inviteError'))
        return
      }

      setCreatedInvite({ id: data.id, url: data.url, scope: requestScope })
      setCopied(false)
      setInvitesRefresh(value => value + 1)
      setInviteEmail(current => current === sentEmail ? '' : current)
      if (data.emailSent) {
        toast.success(t('inviteEmailSent', { email: sentEmail }))
      } else {
        toast.success(sentEmail ? t('inviteCreated') : t('inviteCreatedNoEmail'))
      }
    } catch {
      if (scopeRef.current === requestScope) toast.error(t('inviteError'))
    } finally {
      if (creatingScope.current === requestScope) creatingScope.current = null
      if (scopeRef.current === requestScope) setCreating(false)
    }
  }

  async function copyInviteUrl() {
    if (!inviteUrl) return
    const requestScope = scopeRef.current
    try {
      await navigator.clipboard.writeText(inviteUrl)
      if (scopeRef.current !== requestScope) return
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy')
    }
  }

  async function handleToggleVisibility() {
    if (!companyId || !company) return
    const newVisibility = company.gig_visibility === 'shared' ? 'personal' : 'shared'

    const saved = await confirmedWrite(() => supabase.from('companies').update({ gig_visibility: newVisibility }).eq('id', companyId).select('id').single(), 'id', companyId)

    if (!saved) {
      toast.error(t('visibilityError'))
    } else {
      mutate()
      toast.success(t('visibilityUpdated'))
    }
  }

  async function handleRemoveMember(memberId: string) {
    const saved = await confirmedWrite(() => supabase
      .from('company_members')
      .update({ removed_at: new Date().toISOString() })
      .eq('id', memberId).select('id').single(), 'id', memberId)

    if (!saved) {
      toast.error(t('removeMemberError'))
    } else {
      mutate()
      toast.success(t('memberRemoved'))
    }
  }

  async function handleSaveMemberName() {
    if (!editingMemberId) return
    setSavingName(true)
    const saved = await confirmedWrite(() => supabase
      .from('company_members')
      .update({ full_name: editName || null })
      .eq('id', editingMemberId!).select('id').single(), 'id', editingMemberId)

    if (!saved) {
      toast.error(tc('saveError'))
    } else {
      mutate()
      toast.success(tc('saved'))
      setEditingMemberId(null)
    }
    setSavingName(false)
  }

  if (planLoading || loadError) return <PlanStatus error={loadError} retry={refreshPlan} />

  if (companyLoading || companyError) return (
    <div role={companyError ? 'alert' : 'status'} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
      <p className="text-muted-foreground">{companyError ? t('loadFailed') : tc('loading')}</p>
      {companyError && <Button variant="outline" size="sm" onClick={() => void mutate()}>{t('retry')}</Button>}
    </div>
  )

  if (!isTeam) {
    const emptyState=(
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            {t('title')}
          </CardTitle>
          <CardDescription>{t('upgradeRequired')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t('upgradeDescription')}</p>
        </CardContent>
      </Card>
    )
    return companyId && userId ? <OwnerHandover key={scopeKey} companyId={companyId} userId={userId} owner={isOwner} members={members} emptyState={emptyState} /> : emptyState
  }

  return (
    <div className="space-y-6">
      {/* Members */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            {t('members')}
          </CardTitle>
          <CardDescription>{t('membersDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {members.map((member) => (
            <div key={member.id} className="flex items-center justify-between py-2 px-3 rounded-lg bg-muted/50 gap-2">
              <div className="flex-1 min-w-0">
                {editingMemberId === member.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder={t('namePlaceholder')}
                      className="h-7 text-sm"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveMemberName()
                        if (e.key === 'Escape') setEditingMemberId(null)
                      }}
                      autoFocus
                    />
                    <Button aria-label={tc('save')} size="sm" className="h-7 text-xs px-2" onClick={handleSaveMemberName} disabled={savingName}>
                      {savingName ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="min-w-0">
                      {member.full_name && (
                        <span className="text-sm font-medium block truncate">{member.full_name}</span>
                      )}
                      <span
                        className={`text-sm truncate block ${member.full_name ? 'text-muted-foreground text-xs' : 'font-medium'}`}
                      >
                        {member.email || member.user_id.slice(0, 8) + '...'}
                      </span>
                    </div>
                    {member.role === 'owner' && (
                      <Badge variant="secondary" className="gap-1 shrink-0">
                        <Crown className="h-3 w-3" />
                        {t('owner')}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
              {editingMemberId !== member.id && (
                <div className="flex items-center gap-1 shrink-0">
                  {isOwner && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={tc('edit')}
                      onClick={() => {
                        setEditingMemberId(member.id)
                        setEditName(member.full_name || '')
                      }}
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {isOwner && member.role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('removeMemberConfirmTitle')}
                      onClick={() => setRemoveMemberId(member.id)}
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      {companyId && userId && members.some(m => m.role === 'member' && !m.removed_at) && (
        <OwnerHandover key={scopeKey} companyId={companyId} userId={userId} owner={isOwner} members={members} />
      )}


      {isOwner && (invitesLoading || invitesError) && (
        <div role={invitesError ? 'alert' : 'status'} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
          <p className="text-muted-foreground">{t(invitesError ? 'invitationsLoadFailed' : 'invitationsLoading')}</p>
          {invitesError && <Button variant="outline" size="sm" onClick={() => setInvitesRefresh(value => value + 1)}>{t('retry')}</Button>}
        </div>
      )}
      {/* Pending invitations */}
      {isOwner && pendingInvites.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5" />
              {t('pendingInvitations')}
            </CardTitle>
            <CardDescription>{t('pendingInvitationsDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingInvites.map((invite) => {
              const expiresAt = invite.expires_at
              const isExpired = expiresAt ? new Date(expiresAt).getTime() < now : false
              return (
                <div
                  key={invite.id}
                  className="flex items-center justify-between py-2 px-3 rounded-lg bg-muted/50 gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Mail className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="min-w-0">
                      <span className="text-sm font-medium block truncate">
                        {invite.invited_email || t('openInvite')}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {invite.created_at && t('invitedAgo', { time: timeAgo(invite.created_at) })}
                        {expiresAt && !isExpired && <> · {t('expiresIn', { time: timeUntil(expiresAt as string) })}</>}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={isExpired ? 'destructive' : 'secondary'}>
                      {isExpired ? t('expired') : t('pending')}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('revokeInvite')}
                      onClick={() => setRevokeInviteId(invite.id)}
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}

      {/* Invite */}
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5" />
              {t('inviteMember')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder={t('emailOptional')}
                type="email"
              />
              <Button onClick={handleCreateInvite} disabled={creating}>
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : t('createInvite')}
              </Button>
            </div>
            {inviteUrl && (
              <div className="flex gap-2">
                <Input value={inviteUrl} readOnly className="text-xs" />
                <Button variant="outline" size="sm" onClick={copyInviteUrl}>
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Visibility */}
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle>{t('gigVisibility')}</CardTitle>
            <CardDescription>{t('gigVisibilityDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <Label>{t('sharedMode')}</Label>
                <p className="text-xs text-muted-foreground">{t('sharedModeDescription')}</p>
              </div>
              <Switch checked={company?.gig_visibility === 'shared'} onCheckedChange={handleToggleVisibility} />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Personal filter */}
      {company?.gig_visibility === 'shared' && members.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('personalFilter')}</CardTitle>
            <CardDescription>{t('personalFilterDescription')}</CardDescription>
            {filterError && <div role="alert" className="flex items-center justify-between gap-3 text-sm"><span>{t('filterLoadFailed')}</span><Button variant="outline" size="sm" onClick={retryFilter}>{t('retry')}</Button></div>}
            {!filterLoaded && <p role="status" className="text-sm text-muted-foreground">{tc('loading')}</p>}
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <Label>{t('showOnlyMyData')}</Label>
                <p className="text-xs text-muted-foreground">{t('showOnlyMyDataDesc')}</p>
              </div>
              <Switch aria-label={t('showOnlyMyData')} disabled={!filterLoaded || filterError || filterSaving} checked={showOnlyMyData} onCheckedChange={handleToggleShowOnlyMyData} />
            </div>
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={!!removeMemberId}
        onOpenChange={(open) => {
          if (!open) setRemoveMemberId(null)
        }}
        title={t('removeMemberConfirmTitle')}
        description={t('removeMemberConfirmDesc')}
        confirmLabel={tc('delete')}
        cancelLabel={tc('cancel')}
        variant="destructive"
        onConfirm={() => {
          if (removeMemberId) handleRemoveMember(removeMemberId)
          setRemoveMemberId(null)
        }}
      />
      <ConfirmDialog
        open={!!revokeInviteId}
        onOpenChange={(open) => {
          if (!open) setRevokeInviteId(null)
        }}
        title={t('revokeInviteTitle')}
        description={t('revokeInviteDesc')}
        confirmLabel={t('revokeInvite')}
        cancelLabel={tc('cancel')}
        variant="destructive"
        onConfirm={() => {
          if (revokeInviteId) handleRevokeInvite(revokeInviteId)
          setRevokeInviteId(null)
        }}
      />
    </div>
  )
}
