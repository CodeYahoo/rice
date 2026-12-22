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
   const blob=await loadParts(result.downloadUrl,n=>updateTask(Math.round(n*.98),'下载与校验实测 DOM'))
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
 if(!mosaic)return '<small class="note">'+(group().result?'实测示例 · 已解算 DOM 约 173 MiB':fieldLayouts[field]?.wide?'宽幅旋转拼接 · 无真实坐标':'多航带融合 · 无真实坐标')+'</small>'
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


// T maps original 4096 px photo coordinates to the verified crop. Blend by
// distance from all four edges, regardless of strip direction or draw order.
function blendFrame(ctx,row,output,weights){
 const [[a,b,x],[c,d,y]]=row.T
 const {width:w,height:h,data:dst}=output
 const n=4096,det=a*d-b*c
 const xs=[x,x+a*n,x+b*n,x+(a+b)*n],ys=[y,y+c*n,y+d*n,y+(c+d)*n]
 const left=Math.max(0,Math.floor(Math.min(...xs))),right=Math.min(w,Math.ceil(Math.max(...xs)))
 const top=Math.max(0,Math.floor(Math.min(...ys))),bottom=Math.min(h,Math.ceil(Math.max(...ys)))
 const bw=right-left,bh=bottom-top
 if(bw<=0||bh<=0)return
 const src=ctx.getImageData(left,top,bw,bh).data
 for(let r=top;r<bottom;r++){
  const dy=r+.5-y,dx=left+.5-x
  let u=(d*dx-b*dy)/det,v=(a*dy-c*dx)/det
  let k=r*w+left,j=(r-top)*bw*4
  for(let col=left;col<right;col++,k++,j+=4,u+=d/det,v-=c/det){
   if(!src[j+3])continue
   const edge=Math.max(1,Math.min(u,n-u,v,n-v))/2048
   const cube=edge*edge*edge,weight=cube*cube
   const ratio=weight/(weights[k]+weight)
   weights[k]+=weight
   const i=k*4
   dst[i]+=(src[j]-dst[i])*ratio
   dst[i+1]+=(src[j+1]-dst[i+1])*ratio
   dst[i+2]+=(src[j+2]-dst[i+2])*ratio
   dst[i+3]=255
  }
 }
}

async function composeStrip(rows){
 if(rows.length<2)throw Error('请至少保留两张航片')
 const layout=fieldLayouts[rows[0].layout]
 if(!layout)throw Error('未找到本组航片的配准参数')
 const {wide,size:[w,h]}=layout
 if(wide&&rows.length!==3)throw Error('宽幅拼接需要完整的三张影像，请恢复本组')
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 const ctx=canvas.getContext('2d',{willReadFrequently:!wide})
 const output=wide?null:ctx.createImageData(w,h)
 const weights=wide?null:new Float32Array(w*h)
 for(const [i,row] of rows.entries()){
  const [[a,b,x],[c,d,y]]=row.T
  updateTask(Math.round(92*i/rows.length),(wide?'宽幅旋转拼接 ':'多航带配准融合 ')+(i+1)+' / '+rows.length)
  const res=await fetch(row.url)
  if(!res.ok)throw Error('无法读取 '+row.name)
  const image=await createImageBitmap(await res.blob(),{imageOrientation:'none'})
  try{
   if(image.width!==4096||image.height!==4096)throw Error(row.name+' 的原图尺寸不匹配')
   ctx.resetTransform()
   if(!wide)ctx.clearRect(0,0,w,h)
   ctx.setTransform(a,c,b,d,x,y)
   ctx.drawImage(image,0,0)
   if(!wide)blendFrame(ctx,row,output,weights)
  }finally{image.close()}
 }
 if(!wide){
  if(weights.includes(0))throw Error('剩余航片未覆盖完整田块，请恢复本组或补回缺失航片')
  ctx.putImageData(output,0,0)
 }
 updateTask(96,'生成无坐标 PNG')
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
 canvas.width=canvas.height=1
 if(!blob)throw Error('无法生成拼接图')
 const url=URL.createObjectURL(blob)
 return {relative:true,wide,size:[w,h],registered:rows.length,previewUrl:url,downloadUrl:url}
}
