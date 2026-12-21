// Shared by the page and the inference worker. Only request the selected resource.
async function loadParts(path, progress){
 const list=assetParts[path]
 if(!list)throw Error('资源清单缺失，请刷新网页')
 const pieces=new Array(list.length)
 let next=0,done=0
 progress(0,list.length)
 async function download(){
  while(next<list.length){
   const i=next++, [url,size,sha]=list[i]
   for(let attempt=0;attempt<3;attempt++){
    try{
     const res=await fetch(url,{cache:attempt?'reload':'force-cache',signal:AbortSignal.timeout(120000)})
     if(!res.ok)throw Error(String(res.status))
     const bytes=await res.arrayBuffer()
     if(bytes.byteLength!==size)throw Error('长度不符')
     const hash=await crypto.subtle.digest('SHA-256',bytes)
     if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==sha)throw Error('校验失败')
     pieces[i]=new Blob([bytes])
     progress(++done,list.length)
     break
    }catch(e){
     if(attempt===2)throw Error(path.split('/').pop()+' 第 '+(i+1)+' 片下载失败，请重试。'+e.message)
     await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)))
    }
   }
  }
 }
 await Promise.all([download(),download(),download()])
 return new Blob(pieces)
}
