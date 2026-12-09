'use client'
import {useEffect,useState} from 'react'
import {createClient} from '@/lib/supabase/client'

/** Only opaque ids are stored; message text/recipient/attachments stay server-side. */
export function useMailRequest(open:boolean,invoiceId:string|undefined,kind:'invoice'|'reminder') {
  const [key,setKey]=useState<string|null>(null)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState(false)
  const [reviewId,setReviewId]=useState<string|null>(null)
  useEffect(()=>{
    let active=true;setKey(null);setPending(false);setError(false);setReviewId(null)
    if(!open || !invoiceId)return
    void (async()=>{
      try{
        const {data,error:authError}=await createClient().auth.getUser()
        if(authError || !data.user)throw new Error('Account unavailable')
        const storageKey=`amida-mail:${data.user.id}:${kind}:${invoiceId}`
        const old=localStorage.getItem(storageKey)
        if(active){setKey(storageKey);setPending(!!old);setReviewId(old && localStorage.getItem(storageKey+":review")===old?old:null)}
      }catch{if(active)setError(true)}
    })()
    return()=>{active=false}
  },[open,invoiceId,kind])
  function begin(){
    if(!key)throw new Error('Email request storage unavailable')
    const old=localStorage.getItem(key),id=old || crypto.randomUUID()
    localStorage.setItem(key,id)
    if(localStorage.getItem(key)!==id)throw new Error('Email request could not be saved')
    setPending(true)
    return {requestId:id,resume:!!old}
  }
  function markReview(id:string){
    if(!key || localStorage.getItem(key)!==id)return
    setReviewId(id)
    try{localStorage.setItem(key+":review",id)}catch{setError(true)}
  }
  function clear(id:string){
    if(key && localStorage.getItem(key)===id){localStorage.removeItem(key);localStorage.removeItem(key+":review");setPending(false);setReviewId(null)}
  }
  return {ready:!!key,pending,error,reviewId,markReview,begin,clear}
}
