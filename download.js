// Shared by the page and the inference worker. Only request the selected resource.
async function loadParts(path, progress){
 const list=assetParts[path]
 if(!list)throw Error('资源清单缺失，请刷新网页')
 const pieces=new Array(list.length)
 const received=list.map(()=>0),total=list.reduce((s,p)=>s+p[1],0)
 let next=0,last=-1
 function report(){
  const percent=Math.floor(received.reduce((s,n)=>s+n,0)*100/total)
  if(percent!==last)progress(last=percent,100)
 }
 report()
 async function download(){
  while(next<list.length){
   const i=next++, [url,size,sha]=list[i]
   for(let attempt=0;attempt<3;attempt++){
    const controller=new AbortController()
    let timer
    function heartbeat(){
     clearTimeout(timer)
     timer=setTimeout(()=>controller.abort(),90000)
    }
    try{
     heartbeat()
     const res=await fetch(url,{cache:attempt?'reload':'force-cache',signal:controller.signal})
     if(!res.ok)throw Error(String(res.status))
     const reader=res.body.getReader(),bytes=new Uint8Array(size)
     received[i]=0
     for(;;){
      const {value,done}=await reader.read()
      if(done)break
      heartbeat()
      bytes.set(value,received[i])
      received[i]+=value.byteLength
      report()
     }
     if(received[i]!==size)throw Error('长度不符')
     const hash=await crypto.subtle.digest('SHA-256',bytes)
     if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==sha)throw Error('校验失败')
     pieces[i]=new Blob([bytes])
     break
    }catch(e){
     controller.abort()
     if(attempt===2)throw Error(path.split('/').pop()+' 第 '+(i+1)+' 片下载失败，请重试。'+e.message)
     await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)))
    }finally{clearTimeout(timer)}
   }
  }
 }
 await Promise.all([download(),download(),download()])
 return new Blob(pieces)
}
