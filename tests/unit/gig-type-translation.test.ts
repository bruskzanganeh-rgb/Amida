import {createElement} from 'react'
import {render,screen,fireEvent,waitFor,cleanup,act} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
const m=vi.hoisted(()=>({error:vi.fn()}))
vi.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key,useLocale:()=> 'sv'}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({})}))
vi.mock('sonner',()=>({toast:{error:m.error}}))
import {CreateGigTypeDialog} from '@/components/gig-types/create-gig-type-dialog'
import {EditGigTypeDialog} from '@/components/gig-types/edit-gig-type-dialog'
afterEach(()=>{cleanup();vi.unstubAllGlobals();m.error.mockClear()})
it.each(['create','edit'])('%s translation failure is visible and retry stays available',async kind=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:503})))
 const C=kind==='create'?CreateGigTypeDialog:EditGigTypeDialog
 render(createElement(C as any,{open:true,onOpenChange:vi.fn(),onSuccess:vi.fn(),gigType:{id:'a',name:'Konsert',name_en:null,vat_rate:0,color:null}}))
 const input=document.querySelector<HTMLInputElement>(kind==='create'?'#name':'#edit-name')!;fireEvent.change(input,{target:{value:'Konsert'}})
 const button=screen.getByRole('button',{name:/translate/i});fireEvent.click(button)
 await waitFor(()=>expect(m.error).toHaveBeenCalledWith('translationError'));expect(button.hasAttribute('disabled')).toBe(false)
})
it.each(['create','edit'])('%s late translation preserves manually edited English',async kind=>{
 let finish!:(value:Response)=>void;const pending=new Promise<Response>(resolve=>{finish=resolve});vi.stubGlobal('fetch',vi.fn(()=>pending))
 const C=kind==='create'?CreateGigTypeDialog:EditGigTypeDialog
 render(createElement(C as any,{open:true,onOpenChange:vi.fn(),onSuccess:vi.fn(),gigType:{id:'a',name:'Konsert',name_en:null,vat_rate:0,color:null}}))
 fireEvent.change(document.querySelector(kind==='create'?'#name':'#edit-name')!,{target:{value:'Konsert'}})
 fireEvent.click(screen.getByRole('button',{name:/translate/i}))
 const english=document.querySelector<HTMLInputElement>(kind==='create'?'#name_en':'#edit-name_en')!;fireEvent.change(english,{target:{value:'My concert'}})
 await act(async()=>{finish(new Response(JSON.stringify({translation:'Concert'})));await pending})
 expect(english.value).toBe('My concert')
})
it.each(['create','edit'])('%s keeps unsaved changes until explicit discard',async kind=>{
 const close=vi.fn(),C=kind==='create'?CreateGigTypeDialog:EditGigTypeDialog
 render(createElement(C as any,{open:true,onOpenChange:close,onSuccess:vi.fn(),gigType:{id:'a',name:'Konsert',name_en:null,vat_rate:0,color:null}}))
 const input=document.querySelector<HTMLInputElement>(kind==='create'?'#name':'#edit-name')!
 fireEvent.change(input,{target:{value:'Changed'}})
 fireEvent.click(screen.getByRole('button',{name:'cancel',exact:true}))
 expect(close).not.toHaveBeenCalled();expect(screen.getByRole('alertdialog')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'keepEditing',exact:true}));expect(input.value).toBe('Changed');expect(close).not.toHaveBeenCalled()
 const unload=new Event('beforeunload',{cancelable:true});window.dispatchEvent(unload);expect(unload.defaultPrevented).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'cancel',exact:true}));fireEvent.click(screen.getByRole('button',{name:'discardChanges',exact:true}));expect(close).toHaveBeenCalledWith(false)
})
