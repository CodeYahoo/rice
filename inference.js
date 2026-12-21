// Full-resolution labels are assembled in worker.js. This canvas is only the live display.
let scanWorker=null,windowSize=4096,scanState=null,cut=50
const scanning=()=>scanWorker!==null
const scanVisible=()=>page===1&&!demo()&&!!mosaic&&scanState?.source===mosaic&&scanState?.model===model
const modelLabel=()=>model==='deeplab'?'DeepLabv3+':'U-Net'
// Coordinates are pixel centres in the full DOM, independent of the viewport.
function outwardSign(x,y,theta,width,height){
 const dx=x-width/2,dy=y-height/2
 const dot=dx*Math.cos(theta)+dy*Math.sin(theta)
 // Float32 angles have limited precision near a tangent.
 return Math.abs(dot)<=2e-7*Math.hypot(dx,dy)?0:Math.sign(dot)
}
function forgetScan(){
 if(scanState?.url)URL.revokeObjectURL(scanState.url)
 scanState=null
 $('#prediction').width=1
 $('#tileFrame').hidden=true
}
function scanActions(){
 const plan=`<button class="primary" data-action="next">路径规划<small>（田块分割）</small>${icon('arrow')}</button>`
 if(demo())return '<button class="primary" data-action="home">返回首页</button>'
 if(scanning())return '<button class="primary runScan" data-action="cancelScan">停止识别</button>'
 if(scanVisible()&&scanState.complete)
  return '<button class="secondary" data-action="scan">重新识别</button>'+plan
 return `<button class="primary" data-action="scan" ${mosaic?'':'disabled'}><span class="stepBadge">2</span> 开始倒伏识别</button>`
}
function scanPanel(){
 if(!mosaic)return `<p>请先拼接航片或直接导入 DOM，再对完整影像进行识别。</p>
 <button class="primary" data-action="prev">返回航片拼接</button>
 <button class="secondary" data-action="dom">导入 DOM · GeoTIFF</button>
 <button class="secondary" data-action="sample">查看历史单图示例</button>`
 const s=scanVisible()?scanState:null
 return `<label>原图窗口<select id="windowSize" ${scanning()?'disabled':''}>
 ${[512,1024,2048,4096].map(n=>`<option value="${n}" ${windowSize===n?'selected':''}>${n} × ${n}${n===512?' · 原像素':''}</option>`).join('')}</select></label>
 <small class="scanHint">每窗${windowSize===512?'按原像素输入':'宽高各缩至 1/'+(windowSize/512)+'，输入 512 × 512'}。窗口越大，覆盖范围越广，小斑块细节可能丢失。</small>
 <div id="scanSummary" role="status"></div>
 ${spatialPanel(s)}
 <div class="axisOptions">
 <label>纹理方向 · 结构张量<input type="checkbox" id="axisToggle" ${axesEnabled?'checked':''}></label>
 <div class="scanRow"><small id="axisCount"></small><small>局部纹理估计</small></div>
 <small class="scanHint">识别完成后，点击箭头反向 180°。蓝色表示人工反转，重跑识别会清除修正。</small>
 <label for="coherence">方向一致性阈值 <output id="threshold">${minCoherence.toFixed(2)}</output></label>
 <input type="range" min="0" max="1" step="0.01" id="coherence" value="${minCoherence}" ${axesEnabled?'':'disabled'}>
 </div>
 <div class="tabs">${['原图','叠加','卷帘对比'].map((v,i)=>`<button data-mode="${i}" class="${mode===i?'selected':''}">${v}</button>`).join('')}</div>
 <label>倒伏区域透明度 <output id="opacityValue">${100-alpha}%</output></label><input type="range" aria-label="透明度" id="alpha" value="${100-alpha}" ${mode?'':'disabled'}>
 ${s?.complete?`<a class="saveMask" download="lodging-${model}.tif" href="${s.url}">${icon('down')} 导出整图掩膜 · ${mosaic.relative?'TIFF':'GeoTIFF'}</a>
 <small class="scanHint">0 背景 · 1 倒伏 · 255 无数据</small>`:''}`
}
function scanSummary(){
 const node=$('#scanSummary')
 if(!node)return
 const s=scanVisible()?scanState:null
 if(!s){
  const stride=windowSize*7/8
  node.innerHTML='<small>整图 '+mosaic.size.join(' × ')+' px · 共 '+mosaic.size.map(n=>Math.ceil(n/stride)).reduce((a,b)=>a*b)+' 块</small>'
  return
 }
 const pct=s.complete?100:Math.min(99,Math.floor(100*s.done/s.total))
 node.innerHTML=`<div class="scanRow"><b>${esc(s.message)}</b><span>${pct}%</span></div>
 <progress value="${pct}" max="100"></progress>
 <div class="scanRow"><small>${s.done} / ${s.total} 块 · ${esc(s.backend)}</small><small>${(s.ms/1000).toFixed(1)} s</small></div>
 ${s.valid?`<div class="scanRow"><span>${s.complete?'有效区倒伏占比':'已处理区倒伏占比'}</span><strong>${(100*s.lodged/s.valid).toFixed(2)}%</strong></div>
 <small>倒伏 ${s.lodged.toLocaleString()} / 有效 ${s.valid.toLocaleString()} px</small>`:''}`
}
function scanStyle(){
 scheduleAxes()
 const canvas=$('#prediction')
 canvas.hidden=!scanVisible()||mode===0
 canvas.style.opacity=alpha/100
 canvas.style.clipPath='inset(0 '+(mode===2?100-cut:0)+'% 0 0)'
 $('#tileFrame').hidden=!scanVisible()||!scanning()||!scanState?.rect||mode===0
 if(page===1&&!demo()&&mosaic){
  $('#legend').innerHTML=scanVisible()&&mode?'<b></b>倒伏区域'+(axesEnabled?'<span class="axisKey">→ 纹理方向</span>':'')+(mode===2?' │ 右侧原图':''):''
  if(mode===2&&!$('#split')){
   map.insertAdjacentHTML('beforeend','<input aria-label="卷帘位置" type="range" id="split">')
   $('#split').value=cut
   $('#split').oninput=e=>{cut=+e.target.value;scanStyle()}
  }
 }
 scanSummary()
}
function placeTile(d){
 const [w,h]=mosaic.size
 $('#tileFrame').style.cssText='left:'+100*d.x/w+'%;top:'+100*d.y/h+'%;width:'+100*d.w/w+'%;height:'+100*d.h/h+'%'
}
function paintTile(d){
 const canvas=$('#prediction'),[w,h]=mosaic.size
 const ctx=canvas.getContext('2d')
 const temp=document.createElement('canvas')
 temp.width=d.w;temp.height=d.h
 const tmp=temp.getContext('2d'),pixels=tmp.createImageData(d.w,d.h)
 const data=pixels.data
 for(let k=0;k<d.tile.length;k++)if(d.tile[k]===1){
  data[4*k]=255;data[4*k+1]=57;data[4*k+2]=44;data[4*k+3]=255
 }
 tmp.putImageData(pixels,0,0)
 const sx=canvas.width/w,sy=canvas.height/h,x=Math.round(d.x*sx),y=Math.round(d.y*sy)
 ctx.drawImage(temp,x,y,Math.round((d.x+d.w)*sx)-x,Math.round((d.y+d.h)*sy)-y)
 temp.width=1
}
function endScan(message,blob){
 scanWorker?.terminate();scanWorker=null
 scanState.message=message
 scanState.ms=performance.now()-scanState.start
 scanState.complete=!!blob
 if(blob)scanState.url=URL.createObjectURL(blob)
 busy=false;render()
}
function runScan(){
 if(!mosaic||busy||demo())return
 if(location.protocol==='file:')return tell('请通过本机启动脚本或静态网站打开，以加载浏览器模型')
 forgetScan()
 if(!mode)mode=1
 cut=50
 const [w,h]=mosaic.size,scale=Math.min(1,4096/Math.max(w,h))
 const canvas=$('#prediction')
 canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
 const stride=windowSize*7/8
 const s=scanState={axes:[],axisSamples:0,source:mosaic,model,start:performance.now(),ms:0,valid:0,lodged:0,done:0,
  total:Math.ceil(w/stride)*Math.ceil(h/stride),backend:'浏览器',message:'准备整图'}
 busy=true;problem=''
 try{
  const worker=scanWorker=new Worker('worker.js')
  render()
  worker.onerror=e=>{if(scanWorker===worker)endScan('推理线程错误：'+e.message)}
  worker.onmessage=({data:d})=>{
   if(worker!==scanWorker)return
   try{
    if(d.type==='failure')return endScan('识别失败：'+d.message)
    if(d.type==='complete'){
     s.vectorError=d.vectorError
     if(d.shapes)try{bindPatches(s,d.shapes)}catch(e){s.vectorError=e.message}
     return endScan('整图识别完成',d.blob)
    }
    if(d.type==='status')s.message=d.label
    if(d.type==='start'){
     s.backend=d.backend;s.message='正在推理第 '+(d.done+1)+' 块';s.rect=true;placeTile(d)
    }
    if(d.type==='tile'){
     s.axes.push(d.axes);s.axisSamples+=d.axes.length/5;paintTile(d);s.done=d.done;s.valid=d.valid;s.lodged=d.lodged;s.backend=d.backend
     s.message='已合并 '+d.done+' 块'
    }
    scanStyle();refreshMonitor()
   }catch(e){endScan('结果显示失败：'+e.message)}
  }
  worker.postMessage({model,side:windowSize,src:{size:mosaic.size,png:!!mosaic.relative,file:mosaic.file,
    url:new URL(mosaic.downloadUrl,document.baseURI).href}})
 }catch(e){endScan('浏览器未能启动推理：'+e.message)}
}
setInterval(()=>{
 if(scanning()){
  scanState.ms=performance.now()-scanState.start
  scanSummary();refreshMonitor()
 }
},500)

// One viewport-sized layer keeps arrows crisp even when the DOM is very large.
const axisCanvas=document.createElement('canvas')
axisCanvas.id='textureAxes'
axisCanvas.setAttribute('aria-label','倒伏区纹理方向估计')
map.insertBefore(axisCanvas,$('#caption'))
let arrowHits=[]
let axesEnabled=true,minCoherence=.16,axisFrame=0
function scheduleAxes(){
 if(!axisFrame)axisFrame=requestAnimationFrame(paintAxes)
}
function paintAxes(){
 axisFrame=0
 const s=entryPlan?entryPlan.scan:scanVisible()?scanState:null
 arrowHits=[]
 updateCursor()
 const visible=!!(s&&(entryPlan||((axesEnabled||(boundaries&&s.patches))&&mode)))
 axisCanvas.hidden=!visible
 const count=$('#axisCount')
 if(!visible){
  if(count)count.textContent=!s?'识别后自动计算':!mode?'原图模式隐藏':'已隐藏'
  return
 }
 const W=map.clientWidth,H=map.clientHeight,pixelRatio=Math.min(devicePixelRatio||1,2)
 const sw=scene.getBoundingClientRect(),mw=map.getBoundingClientRect()
 const left=sw.left-mw.left,top=sw.top-mw.top
 const sx=sw.width/mosaic.size[0],sy=sw.height/mosaic.size[1]
 const limit=!entryPlan&&mode===2?Math.min(W,left+sw.width*cut/100):W
 const width=Math.round(W*pixelRatio),height=Math.round(H*pixelRatio)
 if(axisCanvas.width!==width||axisCanvas.height!==height){
  axisCanvas.width=width;axisCanvas.height=height
 }
 const ctx=axisCanvas.getContext('2d')
 ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0)
 ctx.clearRect(0,0,W,H)
 if((entryPlan||boundaries)&&s.patches)drawPatches(ctx,s,left,top,sx,sy,limit,H)
 if(!entryPlan&&!axesEnabled){if(count)count.textContent='已隐藏';return}
 const cells=new Map(),spacing=29
 let qualified=0,sampleIndex=0
 for(const points of s.axes)for(let i=0;i<points.length;i+=5){
  const sample=s.directions?.[sampleIndex++]
  const confidence=points[i+3]
  if(confidence<minCoherence)continue
  qualified++
  const u=left+points[i]*sx,v=top+points[i+1]*sy
  if(u<0||u>limit||v<0||v>H)continue
  const length=Math.min(13,points[i+4]*Math.min(sx,sy)-2)
  if(length<3.8)continue
  const key=Math.floor((v-top)/spacing)+','+Math.floor((u-left)/spacing)
  const score=length*(.5+confidence)
  if(!cells.has(key)||cells.get(key).score<score)cells.set(key,{u,v,length,score,sample,theta:points[i+2],sign:(sample?.reversed?-1:1)*outwardSign(points[i],points[i+1],points[i+2],...mosaic.size)})
 }
 ctx.save()
 ctx.beginPath();ctx.rect(0,0,Math.max(0,limit),H);ctx.clip()
 ctx.lineJoin='round';ctx.lineCap='round'
 const used=new Map()
 let shown=0
 for(const a of [...cells.values()].sort((a,b)=>b.score-a.score)){
  const {u,v,length:L,theta}=a
  const gx=Math.floor(u/spacing),gy=Math.floor(v/spacing)
  let collision=false
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
   const bucket=used.get((gx+i)+','+(gy+j))
   if(bucket?.some(b=>(b.u-u)**2+(b.v-v)**2<(L+b.length+5)**2))collision=true
  }
  if(collision)continue
  const key=gx+','+gy
  if(!used.has(key))used.set(key,[])
  used.get(key).push(a)
  if(a.sample)arrowHits.push({...a,limit})
  shown++
  const tip=Math.min(L*.42,4.7)
  ctx.save();ctx.translate(u,v);ctx.rotate(Math.atan2(sy*Math.sin(theta),sx*Math.cos(theta)))
  ctx.beginPath();ctx.moveTo(-L,0);ctx.lineTo(L,0)
  for(const d of a.sign?[a.sign]:[-1,1]){
   ctx.moveTo(d*(L-tip),-tip*.7);ctx.lineTo(d*L,0);ctx.lineTo(d*(L-tip),tip*.7)
  }
  ctx.strokeStyle='#162816';ctx.lineWidth=3.4;ctx.stroke()
  ctx.strokeStyle=a.sample?.reversed?'#69c8ff':'#ffe653';ctx.lineWidth=1.8;ctx.stroke()
  ctx.restore()
 }
 ctx.restore()
 if(count)count.textContent=shown?'显示 '+shown+' / '+qualified+' 处':qualified?'放大查看纹理方向':s.complete?'无满足阈值的纹理':'分析倒伏区纹理中'
}
