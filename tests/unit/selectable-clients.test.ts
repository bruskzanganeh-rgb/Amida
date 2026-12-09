import {expect,it} from 'vitest'
import {selectableClients} from '@/lib/clients/selectable'
const clients=[{id:'active',archived_at:null},{id:'historic',archived_at:'2026-12-04'},{id:'other',archived_at:'2026-12-04'}]
it('omits archived choices for a new form without mutating the register',()=>{
 expect(selectableClients(clients).map(c=>c.id)).toEqual(['active'])
 expect(clients).toHaveLength(3)
})
it('retains the original or explicitly selected client of an existing record',()=>{
 expect(selectableClients(clients,['historic',null]).map(c=>c.id)).toEqual(['active','historic'])
})
it('restoring the timestamp restores the same identity to new choices',()=>{
 const restored=clients.map(c=>c.id==='historic'?{...c,archived_at:null}:c)
 expect(selectableClients(restored).map(c=>c.id)).toEqual(['active','historic'])
})
