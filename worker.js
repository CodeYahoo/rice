// Runs entirely in a dedicated browser worker. No inference RPC or external CDN.
importScripts('parts.js','download.js','contours.js','ort.webgpu.min.js','geotiff.js')
ort.env.wasm.wasmPaths=new URL('./',self.location.href).href
ort.env.wasm.numThreads=self.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||1):1
ort.env.logLevel='error'
const net=512,plane=net*net
const status=label=>postMessage({type:'status',label})
let session,backend,weights
async function setup(model,preferGPU){
 status('加载模型权重')
 const res=await loadParts('assets/'+model+'.onnx',(i,n)=>status('下载模型权重 · '+i+'/'+n))
 weights=new Uint8Array(await res.arrayBuffer())
 if(preferGPU&&navigator.gpu){
  try{
   if(await navigator.gpu.requestAdapter({powerPreference:'high-performance'})){
    status('初始化 WebGPU')
    session=await ort.InferenceSession.create(weights,{executionProviders:['webgpu','wasm']})
    backend='WebGPU'
    return
   }
  }catch(e){console.warn('WebGPU initialization',e)}
 }
 await useCPU()
}
async function useCPU(){
 status('初始化 WebAssembly')
 backend='WASM · CPU'
 session=await ort.InferenceSession.create(weights,{executionProviders:['wasm']})
 weights=null
}
async function forward(input){
 const rgb=new ort.Tensor('float32',input,[1,3,net,net])
 let result
 try{result=await session.run({rgb})}
 catch(e){
  if(backend!=='WebGPU')throw e
  await session.release().catch(()=>{})
  await useCPU()
  result=await session.run({rgb})
 }
 const scores=result.logits.data
 const probs=new Float32Array(plane)
 for(let i=0;i<plane;i++){
  const delta=scores[i+plane]-scores[i]
  if(!Number.isFinite(delta))throw Error('模型输出无效')
  probs[i]=1/(1+Math.exp(-delta))
 }
 result.logits.dispose();rgb.dispose()
 return probs
}
function inputFor(bytes,stride=4){
 const input=new Float32Array(plane*3)
 for(let i=0,j=0;i<plane;i++,j+=stride){
  input[i]=bytes[j]/255;input[i+plane]=bytes[j+1]/255;input[i+2*plane]=bytes[j+2]/255
 }
 return input
}
async function openImage(src){
 status('读取原始整图')
 let file=src.file
 if(!file){
  const res=await fetch(src.url)
  if(!res.ok)throw Error('原始影像读取失败')
  file=await res.blob()
 }
 if(src.png){
  const bitmap=await createImageBitmap(file)
  return {W:bitmap.width,H:bitmap.height,read:async(x,y,w,h,ctx,dx,dy)=>ctx.drawImage(bitmap,x,y,w,h,dx,dy,w,h)}
 }
 const tif=await GeoTIFF.fromBlob(file)
 const image=await tif.getImage(0),fd=image.getFileDirectory()
 const W=image.getWidth(),H=image.getHeight()
 if(fd.PhotometricInterpretation!==2||image.getSamplesPerPixel()<3)throw Error('模型需要 RGB 三波段影像，请导入可见光 DOM')
 const alpha=[1,2].includes(fd.ExtraSamples?.[0])&&image.getSamplesPerPixel()>3
 const n=alpha?4:3,div=fd.BitsPerSample[0]===16?257:1,nodata=image.getGDALNoData()
 async function read(x,y,w,h,ctx,dx,dy){
  const pixels=await image.readRasters({window:[x,y,x+w,y+h],interleave:true,samples:alpha?[0,1,2,3]:[0,1,2]})
  const tile=ctx.createImageData(w,h),data=tile.data
  for(let i=0,j=0;i<pixels.length;i+=n,j+=4){
   if((alpha&&!pixels[i+3])||(nodata!=null&&pixels[i]===nodata&&pixels[i+1]===nodata&&pixels[i+2]===nodata))continue
   data[j]=pixels[i]/div;data[j+1]=pixels[i+1]/div;data[j+2]=pixels[i+2]/div;data[j+3]=255
  }
  ctx.putImageData(tile,dx,dy)
 }
 return {W,H,fd,read}
}

// Classic little-endian single-band TIFF. Preserve original georeferencing tags verbatim.
function maskFile(mask,W,H,fd){
 const tags=[[256,4,[W]],[257,4,[H]],[258,3,[8]],[259,3,[1]],[262,3,[1]],[273,4,[0]],[277,3,[1]],[278,4,[H]],[279,4,[mask.length]],[42113,2,'255']]
 for(const [id,type,name] of [[33550,12,'ModelPixelScale'],[33922,12,'ModelTiepoint'],[34264,12,'ModelTransformation'],[34735,3,'GeoKeyDirectory'],[34736,12,'GeoDoubleParams'],[34737,2,'GeoAsciiParams']]){
  if(fd[name]!=null)tags.push([id,type,fd[name]])
 }
 tags.sort((a,b)=>a[0]-b[0])
 let offset=(14+tags.length*12+7)&~7
 const entries=tags.map(([id,t,a])=>{
  const bytes=t===2?new TextEncoder().encode(String(a).replace(/\0+$/,'')+'\0'):a
  const len=bytes.length*({2:1,3:2,4:4,12:8}[t])
  const pos=offset
  if(len>4)offset+=(len+7)&~7
  return {id,t,bytes,len,pos}
 })
 const buf=new ArrayBuffer(offset),v=new DataView(buf)
 v.setUint16(0,0x4949,true);v.setUint16(2,42,true);v.setUint32(4,8,true);v.setUint16(8,entries.length,true)
 entries.forEach(({id,t,bytes,len,pos},i)=>{
  const at=10+12*i
  v.setUint16(at,id,true);v.setUint16(at+2,t,true);v.setUint32(at+4,bytes.length,true)
  if(len>4)v.setUint32(at+8,pos,true)
  else pos=at+8
  if(id===273)bytes=[offset]
  for(const n of bytes){
   if(t===2){v.setUint8(pos,n);pos++}
   if(t===3){v.setUint16(pos,n,true);pos+=2}
   if(t===4){v.setUint32(pos,n,true);pos+=4}
   if(t===12){v.setFloat64(pos,n,true);pos+=8}
  }
 })
 return new Blob([buf,mask],{type:'image/tiff'})
}

// Every core writes exactly once. Neighboring windows include context on both sides.
async function scan({src,model,side,preferGPU=true}){
 const {W,H,fd,read}=await openImage(src)
 if(W!==src.size[0]||H!==src.size[1])throw Error('原图尺寸与项目记录不符')
 if(W*H>450000000)throw Error('当前整图掩膜超过浏览器内存预算，请分地块导入')
 const halo=side/16,step=side-2*halo
 const total=Math.ceil(W/step)*Math.ceil(H/step)
 const mask=new Uint8Array(W*H)
 const full=new OffscreenCanvas(side,side),ctx=full.getContext('2d',{willReadFrequently:true})
 const small=new OffscreenCanvas(net,net).getContext('2d',{willReadFrequently:true})
 small.imageSmoothingQuality='high'
 const lookup=Array.from({length:step},(_,i)=>{
  const z=(halo+i+.5)*net/side-.5,k=Math.floor(z)
  return [k,z-k]
 })
 await setup(model,preferGPU)
 let done=0,valid=0,lodged=0,skipped=0
 for(let y=0;y<H;y+=step)for(let x=0;x<W;x+=step){
  const w=Math.min(step,W-x),h=Math.min(step,H-y)
  const left=Math.max(0,x-halo),top=Math.max(0,y-halo)
  const right=Math.min(W,x+step+halo),bottom=Math.min(H,y+step+halo)
  postMessage({type:'start',x,y,w,h,done,total,backend})
  ctx.clearRect(0,0,side,side)
  await read(left,top,right-left,bottom-top,ctx,left-x+halo,top-y+halo)
  const core=ctx.getImageData(halo,halo,w,h).data
  let count=0
  for(let k=3;k<core.length;k+=4)if(core[k])count++
  let probs
  if(count){
   small.fillStyle='rgb(128,128,128)';small.fillRect(0,0,net,net)
   small.drawImage(full,0,0,net,net)
   probs=await forward(inputFor(small.getImageData(0,0,net,net).data))
  }else skipped++
  valid+=count
  const tile=new Uint8Array(w*h)
  for(let j=0;j<h;j++){
   const [iy,fy]=lookup[j]
   for(let i=0;i<w;i++){
    const p=j*w+i
    if(!core[p*4+3]){tile[p]=255;continue}
    const [ix,fx]=lookup[i],k=iy*net+ix
    const topP=probs[k]*(1-fx)+probs[k+1]*fx
    const botP=probs[k+net]*(1-fx)+probs[k+net+1]*fx
    if(topP*(1-fy)+botP*fy>.5){tile[p]=1;lodged++}
   }
   mask.set(tile.subarray(j*w,j*w+w),(y+j)*W+x)
  }
  const axes=count?textureAxes(core,tile,w,h,x,y):new Float32Array()
  postMessage({type:'tile',x,y,w,h,tile,axes,done:++done,total,backend,valid,lodged,skipped},[tile.buffer,axes.buffer])
 }
 if(!valid)throw Error('没有可推理的有效像素')
 status('合并整图掩膜')
 const blob=maskFile(mask,W,H,fd||{})
 status('提取整图斑块边界')
 let shapes=null,vectorError=''
 try{shapes=vectorize(mask,W,H,lodged)}catch(e){vectorError=e.message}
 postMessage({type:'complete',blob,valid,lodged,total,skipped,backend,shapes,vectorError})
}
self.onmessage=async({data})=>{
 try{
  if(data.testRGB){
   await setup(data.model,false)
   const p=await forward(inputFor(data.testRGB,3))
   postMessage({type:'test',mask:Uint8Array.from(p,v=>Number(v>.5))})
  }else await scan(data)
 }catch(e){console.error(e);postMessage({type:'failure',message:String(e.message||e).slice(0,200)})}
}

// The local tensor is evaluated on the original RGB data, never on the overlay.
// Chessboard distance gives an inscribed square of class-1 pixels. Both the
// gradient stencil and the displayed glyph stay inside that same component.
function textureAxes(rgba,labels,width,height,x0,y0){
 const distance=new Uint16Array(width*height)
 for(let y=0;y<height;y++)for(let x=0,i=y*width;x<width;x++,i++){
  if(labels[i]!==1)continue
  distance[i]=!x||!y||x===width-1?1:1+Math.min(distance[i-1],distance[i-width-1],distance[i-width],distance[i-width+1])
 }
 for(let y=height-1;y>=0;y--)for(let x=width-1,i=y*width+x;x>=0;x--,i--){
  if(distance[i]<=1)continue
  distance[i]=y===height-1?1:Math.min(distance[i],1+Math.min(distance[i+1],distance[i+width-1],distance[i+width],distance[i+width+1]))
 }
 const lum=i=>.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2]
 const axes=[]
 for(let y=16;y<height;y+=32)for(let x=16;x<width;x+=32){
  const clearance=distance[y*width+x]-1
  if(clearance<10)continue
  const radius=Math.min(30,clearance-2)
  let xx=0,xy=0,yy=0,n=0
  for(let dy=-radius;dy<=radius;dy+=2)for(let dx=-radius;dx<=radius;dx+=2){
   const r2=(dx*dx+dy*dy)/(radius*radius)
   if(r2>=1)continue
   const k=(y+dy)*width+x+dx,step=2*width
   const tl=lum(k-step-2),tr=lum(k-step+2),bl=lum(k+step-2),br=lum(k+step+2)
   const gx=(tr+br-tl-bl+2*(lum(k+2)-lum(k-2)))/8
   const gy=(bl+br-tl-tr+2*(lum(k+step)-lum(k-step)))/8
   const weight=(1-r2)**2
   xx+=weight*gx*gx;xy+=weight*gx*gy;yy+=weight*gy*gy;n+=weight
  }
  const energy=xx+yy
  if(energy<n)continue
  // Minor eigenvector points along the texture, angle clockwise from image +x.
  const coherence=Math.hypot(xx-yy,2*xy)/energy
  const theta=(.5*Math.atan2(-2*xy,yy-xx)+Math.PI)%Math.PI
  axes.push(x0+x+.5,y0+y+.5,theta,coherence,clearance)
 }
 return new Float32Array(axes)
}
