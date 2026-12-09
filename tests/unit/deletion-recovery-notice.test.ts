import { createElement } from 'react'
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key}))
import { DeletionRecoveryNotice } from '@/components/auth/deletion-recovery-notice'
const fetchMock=vi.fn(),key='amida-deletion-receipt:test'
beforeEach(()=>{sessionStorage.clear();fetchMock.mockReset();vi.stubGlobal('fetch',fetchMock)})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('does not contact the server or show notice without a receipt',()=>{
 render(createElement(DeletionRecoveryNotice));expect(fetchMock).not.toHaveBeenCalled();expect(screen.queryByRole('status')).toBeNull()
})
it('confirms and clears only a server-confirmed receipt',async()=>{
 sessionStorage.setItem(key,'a'.repeat(64));fetchMock.mockResolvedValue(new Response(JSON.stringify({completed:true})))
 render(createElement(DeletionRecoveryNotice));await screen.findByText('deletionConfirmed');expect(sessionStorage.getItem(key)).toBeNull()
 expect(fetchMock.mock.calls[0][1].method).toBe('PUT')
})
it('retains unresolved receipt and supports an explicit recheck',async()=>{
 sessionStorage.setItem(key,'a'.repeat(64));fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({completed:false}))).mockResolvedValueOnce(new Response(JSON.stringify({completed:true})))
 render(createElement(DeletionRecoveryNotice));await screen.findByText('deletionUnconfirmed');expect(sessionStorage.getItem(key)).not.toBeNull()
 fireEvent.click(screen.getByText('deletionCheckAgain'));await screen.findByText('deletionConfirmed');expect(sessionStorage.getItem(key)).toBeNull()
})
it('does not mistake failed status or unreadable response for confirmation',async()=>{
 sessionStorage.setItem(key,'a'.repeat(64));fetchMock.mockResolvedValue(new Response(JSON.stringify({completed:true}),{status:503}))
 render(createElement(DeletionRecoveryNotice));await waitFor(()=>expect(screen.queryByText('deletionUnconfirmed')).not.toBeNull());expect(sessionStorage.getItem(key)).not.toBeNull()
})
