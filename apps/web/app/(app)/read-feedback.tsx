'use client'

import { useCallback, useState } from 'react'

/** 读取失败保留旧资料并给出重试；错误正文不直接透传，避免显示服务端细节。 */
export function useReadFeedback() {
  const [failed,setFailed]=useState(false)
  const read=useCallback(async(work:()=>Promise<void>)=>{
    setFailed(false)
    try{await work()}catch{setFailed(true)}
  },[])
  return {read,failed}
}

export function ReadFeedback({failed,retry}:{failed:boolean;retry:()=>void}) {
  return failed?<div className="alert alert-warn" role="alert">资料读取失败，原有资料已保留。请检查网络后重试。 <button className="btn btn-sm" onClick={retry}>重新读取</button></div>:null
}

export async function checkedRead(url:string) {
  const r=await fetch(url)
  if(!r.ok)throw new Error('读取失败')
  return r.json()
}
