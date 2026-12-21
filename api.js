window.riceService ??= {}
let mosaic=null,busy=false,problem='',progress=0,stage=''
const seeingDOM=()=>!demo()&&!!mosaic&&(preview||page!==0)
function invalidate(){
 leaveEntry();parcels.reset()
 forgetScan()
 if(mosaic?.prepared)URL.revokeObjectURL(mosaic.downloadUrl)
 if(mosaic?.imported){URL.revokeObjectURL(mosaic.downloadUrl);URL.revokeObjectURL(mosaic.previewUrl)}
 if(mosaic?.relative)URL.revokeObjectURL(mosaic.previewUrl)
 mosaic=null;problem=''
 if(location.hash.startsWith('#dom='))history.replaceState(null,'',location.pathname)
}
function updateTask(n,text){
 progress=n;stage=text;refreshMonitor()
 if($('#stage')){$('#stage').textContent=text+'  '+n+'%';$('#bar').value=n}
}
async function stitch(){
 if(busy)return
 beginMonitor(group().result?'加载成果':'航片拼接')
 busy=true;problem='';progress=1;stage='检查示例';render()
 try{
  if(group().result){
   const result=group().result
   const thumb=new Image()
   thumb.src=result.previewUrl
   await thumb.decode()
   const blob=await loadParts(result.downloadUrl,(n,total)=>updateTask(Math.round(n/total*98),'下载实测 DOM · '+n+'/'+total))
   const file=new File([blob],'field-4-DOM.tif',{type:'image/tiff'})
   mosaic={...result,file,downloadUrl:URL.createObjectURL(file)}
  }else{
   mosaic=await composeStrip(selected)
  }
  updateTask(100,'成果已就绪')
  preview=true
 }catch(e){
  problem=e.message==='Failed to fetch'?'下载中断，请检查网络后重试':e.message
 }finally{busy=false;finishMonitor();render()}
}
function resultCard(){
 if(busy)return '<div class="task"><b id="stage">'+esc(stage)+'  '+progress+'%</b><progress id="bar" max="100" value="'+progress+'"></progress></div>'
 if(problem)return '<div class="task error" role="alert">'+esc(problem)+'<button data-action="dismiss">关闭提示</button></div>'
 if(!mosaic)return '<small class="note">'+(group().result?'实测示例 · 已解算 DOM 约 173 MiB':'模拟航片 · 按影像特征拼接，无真实坐标')+'</small>'
 const m=mosaic
 if(m.imported)return `<div class="task"><b>已导入 · 无需拼接</b>
 <label>坐标系 <b>${esc(m.crs)}</b></label><label>影像尺寸 <b>${m.size.join(' × ')} px</b></label>
 <label>像元大小 <b>${esc(m.spacing)}</b></label>
 <small>本地预览 · 原始文件未上传</small>
 <a download="${esc(m.name)}" href="${m.downloadUrl}">${icon('down')} 下载原始 GeoTIFF</a></div>`
 if(m.relative)return `<div class="task"><b>拼接图 · ${m.registered} 张 · ${m.size.join(' × ')} px</b>
 <div>像素坐标，未地理配准</div>
 <a download="mosaic.png" href="${m.downloadUrl}">${icon('down')} 导出拼接图 · PNG</a></div>`
 return `<div class="task"><b>${m.prepared?'预计算 DOM':'DOM 正射影像'} · ${m.registered} 张已配准</b>
 <label>坐标系 <b>UTM ${m.zone} · ${m.crs}</b></label>
 <label>输出尺寸 <b>${m.size.join(' × ')} px</b></label>
 <label>像元大小 <b>${(m.transform[1]*100).toFixed(2)} cm</b></label>
 <small>${m.strip?'单航带横向平坦假设 · ':''}未验证地面精度</small>
 <a download="field-4-DOM.tif" href="${m.downloadUrl}">${icon('down')} 导出 DOM · GeoTIFF</a></div>`
}


async function composeStrip(rows){
 if(rows.length<2)throw Error('请至少保留两张有重叠的航片')
 const N=2048
 const corners=rows.flatMap(({T})=>[[0,0],[0,N],[N,N],[N,0]].map(([x,y])=>T.map(([a,b,c])=>a*x+b*y+c)))
 const limits=[0,1].map(i=>[Math.floor(Math.min(...corners.map(p=>p[i]))),Math.ceil(Math.max(...corners.map(p=>p[i])))])
 const [[left,right],[top,bottom]]=limits
 const canvas=document.createElement('canvas')
 canvas.width=right-left;canvas.height=bottom-top
 const out=canvas.getContext('2d')
 const slice=document.createElement('canvas')
 slice.width=slice.height=N
 const ctx=slice.getContext('2d')
 for(let i=0;i<rows.length;i++){
  const [[a,b,x],[c,d,y]]=rows[i].T
  const dy=i?y-rows[i-1].T[1][2]:0
  if(dy>N-100)throw Error('剩余航片之间有缺口，请恢复本组后重试')
  updateTask(Math.round(90*(i+1)/rows.length),'按图像特征拼接 '+(i+1)+' / '+rows.length)
  const image=new Image()
  image.src=rows[i].url
  await image.decode()
  ctx.globalCompositeOperation='copy'
  ctx.drawImage(image,0,0)
  if(i){
   const seam=(N-dy)/2
   const fade=ctx.createLinearGradient(0,seam-25,0,seam+25)
   fade.addColorStop(0,'transparent');fade.addColorStop(1,'black')
   ctx.globalCompositeOperation='destination-in'
   ctx.fillStyle=fade;ctx.fillRect(0,0,N,N)
  }
  out.setTransform(a,c,b,d,x-left,y-top)
  out.drawImage(slice,0,0)
 }
 updateTask(96,'生成无坐标 PNG')
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
 if(!blob)throw Error('无法生成拼接图')
 const url=URL.createObjectURL(blob)
 return {relative:true,size:[canvas.width,canvas.height],registered:rows.length,previewUrl:url,downloadUrl:url}
}

