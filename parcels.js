// Estimate rectangular plots from a reduced RGB orthomosaic. All measurements
// inside this function are preview pixels. No trained weights or ground truth.
function analyze(pixels,w,h,mode){
 if(mode==='auto'){
  // Estimate the amount of fine crop texture at a common preview size.
  let count=0,rough=0
  for(let i=4*w;i<pixels.length;i+=4*7){
   const r=pixels[i],g=pixels[i+1],b=pixels[i+2]
   if(pixels[i+3]<170||g<=48||g<=b*1.19+4||g<=r*.84||g-b<=16)continue
   count++
   if(Math.abs(g-pixels[i-3])>12)rough++
  }
  mode=count>=100&&rough/count>.5?'near':'standard'
 }
 if(mode==='standard')return {mode,boxes:findParcels(pixels,w,h,false)}
 // Area averaging suppresses individual leaves before looking for long edges.
 const factor=Math.min(3,Math.max(1,Math.floor(Math.min(w,h)/145))),W=Math.floor(w/factor),H=Math.floor(h/factor)
 const reduced=new Uint8ClampedArray(W*H*4),fine=new Uint8Array(W*H)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const start=(y*w+x)*factor*4
  for(let c=0;c<4;c++){
   let total=0
   for(let j=0;j<factor;j++)for(let i=0;i<factor;i++){
    const k=start+4*(j*w+i)+c
    total+=pixels[k]
    if(c===1&&Math.abs(pixels[k]-pixels[k+4])>5)fine[y*W+x]++
   }
   reduced[4*(y*W+x)+c]=total/(factor*factor)
  }
 }
 return {mode,boxes:findParcels(reduced,W,H,true,fine).map(ps=>ps.map(([x,y])=>[x*W*factor/w,y*H*factor/h]))}
}
function findParcels(rgba,W,H,near,fine){
 const N=W*H,crop=new Uint8Array(N),lum=new Float32Array(N)
 for(let i=0;i<N;i++){
  const k=4*i,r=rgba[k],g=rgba[k+1],b=rgba[k+2]
  lum[i]=.3*r+.6*g+.1*b
  crop[i]=rgba[k+3]>170&&g>(near?40:48)&&g>b*(near?1.15:1.19)+4&&g>r*.84&&g-b>(near?12:16)?1:0
 }
 // Box-filtered vegetation occupancy separates fields across paths and ditches.
 const stride=W+1,integral=new Uint32Array(stride*(H+1))
 for(let y=0;y<H;y++){
  let count=0
  for(let x=0;x<W;x++){
   count+=crop[y*W+x]
   integral[(y+1)*stride+x+1]=count+integral[y*stride+x+1]
  }
 }
 const cells=new Uint8Array(N),radius=Math.max(2,Math.round(Math.min(W,H)*.005))
 const span=radius*2+1
 for(let y=radius;y<H-radius;y++)for(let x=radius;x<W-radius;x++){
  const start=(y-radius)*stride+x-radius,end=start+span*stride
  if(integral[end+span]-integral[end]-integral[start+span]+integral[start]>.74*span*span)cells[y*W+x]=1
 }
 if(near){
  // Break long non-crop corridors even if vegetation bridges one end.
  for(let y=0;y<H;y++){
   let count=0
   for(let x=0;x<W;x++)count+=crop[y*W+x]
   if(count<W*.36)cells.fill(0,y*W,y*W+W)
  }
 }
 const queue=new Int32Array(N),boxes=[]
 const short=Math.min(W,H),minSide=Math.max(12,short*.075)
 for(let i=0;i<N;i++){
  if(!cells[i])continue
  cells[i]=2;queue[0]=i
  let n=1
  for(let j=0;j<n;j++){
   const p=queue[j]
   for(const k of [p-1,p+1,p-W,p+W])if(cells[k]===1){cells[k]=2;queue[n++]=k}
  }
  for(let j=0;j<n;j++)cells[queue[j]]=0
  if(n<Math.max(N*(near ? .019 : .006),minSide*minSide))continue
  // Search for a minimum-area rotated box, sampling both sides of the component.
  let best=Infinity,box
  for(let angle=-45;angle<45;angle+=.5){
   const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180)
   let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity
   const step=Math.max(1,Math.floor(n/8000))
   for(let j=0;j<n;j+=step){
    const p=queue[j],x=p%W,y=Math.floor(p/W),u=x*c+y*s,v=y*c-x*s
    l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v)
   }
   const a=(r-l)*(b-t)
   if(a<best){best=a;box={c,s,l,t,r,b}}
  }
  if(n/best<.48)continue
  const {c,s}=box
  function index(u,v){
   const x=Math.round(u*c-v*s),y=Math.round(u*s+v*c)
   return x<0||x>=W||y<0||y>=H?-1:y*W+x
  }
  // Trim irregular fringes, retaining the widest run of well-supported rows.
  function trim(a,b,d,e,vertical){
   let start=-1,len=0,out
   for(let i=Math.ceil(a);i<=b;i++){
    let hits=0
    for(let j=Math.ceil(d);j<=e;j++)hits+=crop[vertical?index(i,j):index(j,i)]||0
    if(hits/(e-d)>(near ? .53 : .62)){
     if(start<0)start=i
     if(i-start>len){len=i-start;out=[start,i]}
    }else start=-1
   }
   return out||[a,b]
  }
  const [l,r]=trim(box.l,box.r,box.t,box.b,true)
  const [t,b]=trim(box.t,box.b,l,r,false)
  // Look for narrow persistent dark ridges between crop strips. Allow a
  // small tilt relative to the box. A diagonal shadow has low support.
  function ridge(a,b,d,e,vertical){
   let top=near ? (e-d>short*1.75 ? .60 : e-d<short*.55 ? .84 : .715) : .48,split=null
   if(b-a<Math.max(2*minSide,short*.24)||e-d<short*.22)return null
   const sample=(i,j)=>lum[vertical?index(i,j):index(j,i)]
   for(let i=Math.ceil(a+minSide);i<=b-minSide;i+=1){
    for(let slope=near ? -.18 : -.08;slope<(near ? .181 : .081);slope+=.01){
     let score=0,total=0,gap=0
     for(let j=d+5;j<e-5;j+=2){
      const u=i+(j-(d+e)/2)*slope
      const mid=Math.min(sample(u-.6,j),sample(u+.6,j))
      const side=Math.min(sample(u-5,j),sample(u+5,j))
      if(side-mid>Math.max(9,.115*side))score++
      if(near&&crop[vertical?index(u-8,j):index(j,u-8)]&&crop[vertical?index(u+8,j):index(j,u+8)]&&!crop[vertical?index(u,j):index(j,u)])gap++
      total++
     }
     const support=Math.max(score,gap)/total
     if(support>top){top=support;split={i,top,slope}}
    }
   }
   return split
  }
  function emit(l,t,r,b,depth,sides={}){
   if(r-l<minSide||b-t<minSide||(!near&&Math.max(r-l,b-t)>5*Math.min(r-l,b-t)))return
   if(depth<3){
    const col=ridge(l,r,t,b,true),row=ridge(t,b,l,r,false)
    if(col&&(!row||col.top>=row.top)){
     const border=y=>col.i+(near?col.slope:0)*(y-(t+b)/2)
     emit(l,t,col.i-1,b,depth+1,{...sides,right:border})
     emit(col.i+1,t,r,b,depth+1,{...sides,left:border});return
    }
    if(row){
     const border=x=>row.i+(near?row.slope:0)*(x-(l+r)/2)
     emit(l,t,r,row.i-1,depth+1,{...sides,bottom:border})
     emit(l,row.i+1,r,b,depth+1,{...sides,top:border});return
    }
   }
   // Long strips are common in extended flight mosaics. Require two
   // detected margins, not just a thin crop-coloured image fragment.
   const tall=b-t>r-l
   const elongated=near&&Math.max(r-l,b-t)>6*Math.min(r-l,b-t)
   if(near&&(r-l)*(b-t)<N*.023)return
   if(elongated){
    const [a,z]=tall?[t,b]:[l,r]
    const [low,high]=tall?[sides.left,sides.right]:[sides.top,sides.bottom]
    if(!low||!high)return
    const widths=[high(a)-low(a),high(z)-low(z)]
    if(Math.min(...widths)<Math.max(minSide,short*.15,(z-a)/10))return
    // Sample across the fitted strip so slanted banks do not admit a
    // parallel ditch or let the adjacent crop mask a non-crop section.
    for(let band=0;band<5;band++){
     let hits=0,textured=0
     for(let i=0;i<12;i++){
      const v=a+(z-a)*(band+(i+.5)/12)/5
      for(let j=0;j<12;j++){
       const u=low(v)+(high(v)-low(v))*(j+.5)/12
       const k=tall?index(u,v):index(v,u)
       hits+=crop[k]||0
       if(fine[k])textured++
      }
     }
     if(hits<.8*144||textured<.75*144)return
    }
   }
   let covered=0,total=0,texture=0,core=0,flat=0
   for(let y=t;y<=b;y+=3)for(let x=l;x<=r;x+=3){
    if(near&&!fine[index(x,y)])flat++
    total++;covered+=crop[index(x,y)]||0
    if(x-l<(r-l)*.21||r-x<(r-l)*.21||y-t<(b-t)*.21||b-y<(b-t)*.21)continue
    core++
    const value=lum[index(x,y)]
    if(Math.abs(lum[index(x+2,y)]-value)>4||Math.abs(lum[index(x,y+2)]-value)>4)texture++
   }
   if(flat/total>.27||covered/total<.68||!core||texture/core<.22)return
   // Pull each side in past roadside vegetation and low-coverage margins.
   function inset(a,z,d,e,vertical){
    const dir=Math.sign(z-a),limit=Math.min(short*.036,Math.abs(z-a)*.12)
    let best=0,offset=0
    for(let k=0;k<=limit;k++){
     const u=a+k*dir
     let sum=0,num=0
     for(let v=d+2;v<e-2;v+=2){
      const at=q=>vertical?index(q,v):index(v,q)
      const before=at(u-2*dir),after=at(u+2*dir)
      sum+=(crop[after]||0)-(crop[before]||0)+Math.min(.5,Math.abs(lum[after]-lum[before]||0)/100)
      num++
     }
     const score=sum/num-.005*k
     if(score>best){best=score;offset=k}
    }
    // A rectangle can otherwise protrude into transparent corners, or pick
    // up a grassy verge. Require several consecutive crop-supported lines.
    let run=0,margin=0
    for(let k=0;k<=limit;k++){
     let valid=0,hits=0,count=0
     for(let v=d+2;v<e-2;v+=2){
      const u=a+k*dir,idx=vertical?index(u,v):index(v,u)
      count++;valid+=rgba[4*idx+3]>170?1:0;hits+=crop[idx]||0
     }
     run=valid===count&&hits>=count*.88?run+1:0
     if(run===4){margin=k-3;break}
    }
    return a+dir*(Math.max(margin,best>.23?offset:0)+1.5)
   }
   const L=inset(l,r,t,b,true),R=inset(r,l,t,b,true)
   const T=inset(t,b,l,r,false),B=inset(b,t,l,r,false)
   l=L;r=R;t=T;b=B
   // Clip the fit to the valid image footprint, including oblique edges.
   const good=(u,v)=>rgba[4*index(u,v)+3]>170
   for(let k=0;k<short*.055;k++){
    const tl=!good(l,t),tr=!good(r,t),bl=!good(l,b),br=!good(r,b)
    if(!tl&&!tr&&!bl&&!br)break
    if(tl||bl)l++
    if(tr||br)r--
    if(tl||tr)t++
    if(bl||br)b--
   }
   if(r-l<minSide*.7||b-t<minSide*.7)return
   // Keep outer ends off non-crop wedges such as an oblique road corner.
   // Require vegetation support in each third; ignore small isolated gaps.
   if(near){
    function supportedEnd(y,dir){
     const limit=Math.min(18,(b-t)*.24)
     for(let i=0;i<=limit;i++){
      const v=y+i*dir
      const a=sides.left?sides.left(v)+3:l,z=sides.right?sides.right(v)-3:r
      let ok=true
      for(let band=0;band<3;band++){
       let hits=0
       for(let j=0;j<12;j++){
        const x=a+(z-a)*(band+(j+.5)/12)/3
        for(let k=0;k<3;k++)hits+=crop[index(x,v+k*dir)]||0
       }
       if(hits<30)ok=false
      }
      if(ok)return v
     }
     return y
    }
    if(!sides.top)t=supportedEnd(t,1)
    if(!sides.bottom)b=supportedEnd(b,-1)
   }
   const corners=[[l,t],[r,t],[r,b],[l,b]].map(([u,v])=>{
    if(!near)return [u,v]
    const side=u===l?sides.left:sides.right,end=v===t?sides.top:sides.bottom
    let x=u,y=v
    for(let k=0;k<4;k++){
     if(side)x=side(y)+(u===l?2:-2)
     if(end)y=end(x)+(v===t?2:-2)
    }
    return [x,y]
   })
   if(corners[1][0]-corners[0][0]<minSide*.4||corners[2][0]-corners[3][0]<minSide*.4||
      corners[3][1]-corners[0][1]<minSide*.4||corners[2][1]-corners[1][1]<minSide*.4)return
   const pts=corners.map(([u,v])=>[(u*c-v*s+.5)/W,(u*s+v*c+.5)/H])
   if(pts.every(p=>p.every(z=>z>=0&&z<=1)))boxes.push(pts)
  }
  emit(l,t,r,b,0)
 }
 return boxes
}

if(typeof document==='undefined'){
 self.onmessage=({data:{pixels,w,h,mode}})=>self.postMessage(analyze(pixels,w,h,mode))
}else{
 window.parcels=parcelEditor()
}
function parcelEditor(){
 const parcelWorkerURL=document.currentScript.src
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 svg.id='parcelLayer'
 map.insertBefore(svg,$('#caption'))
 const scales={auto:'自动',near:'近景',standard:'常规'}
 let mode='auto',resolved='',running=false
 let source=null,plots=[],active=0,main=0,tool='',draft=[],history=[],task=null,status='',next=1,grab=null
 const enabled=()=>page===2&&seeingDOM()
 const currentPlot=()=>plots.find(p=>p.id===active)
 const largest=()=>plots.reduce((a,b)=>!a||b.area>a.area?b:a,null)
 const areaLabel=p=>coordinates(source)?(p.area/666.6667).toFixed(2)+' 亩':Math.round(p.area).toLocaleString()+' px²'
 function signed(ps){
  const [x0,y0]=ps[0]
  return ps.reduce((sum,[x,y],i)=>{
   const [a,b]=ps[(i+1)%ps.length]
   return sum+(x-x0)*(b-y0)-(y-y0)*(a-x0)
  },0)/2
 }
 function measure(ps){
  const geo=coordinates(source)
  return Math.abs(signed(geo?ps.map(geo.utm):ps))
 }
 function valid(ps){
  if(ps.length<3||Math.abs(signed(ps))<4)return false
  const cross=([x,y],[u,v],[i,j])=>(u-x)*(j-y)-(v-y)*(i-x)
  const n=ps.length
  for(let i=0;i<n;i++){
   const a=ps[i],b=ps[(i+1)%n]
   if(Math.hypot(a[0]-b[0],a[1]-b[1])<1)return false
   for(let j=i+2;j<n;j++){
    if(!i&&j===n-1)continue
    const c=ps[j],d=ps[(j+1)%n]
    if([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k])))continue
    if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return false
   }
  }
  return true
 }
 function reset(){
  mode='auto';resolved='';running=false
  task?.terminate();task=null;source=null;plots=[];history=[];draft=[];tool='';status='';grab=null;main=active=0;next=1
  svg.replaceChildren()
 }
 function remember(){
  history.push(structuredClone({plots,active,main,next,mode,resolved,boxes:source.autoBoxes,status}))
  if(history.length>30)history.shift()
 }
 function plot(ps,type){
  return {ps,type,id:next++,area:measure(ps),partial:ps.some(p=>p.some((v,k)=>v<source.size[k]*.04||v>source.size[k]*.96))}
 }
 function restoreAuto(){
  plots=source.autoBoxes.map(ps=>plot(ps,'自动')).sort((a,b)=>b.area-a.area)
  plots.forEach((p,i)=>p.id=i+1);next=plots.length+1
  active=main=plots[0]?.id||0
  status=plots.length?'候选边界待复核':'未找到规则田块，请手绘'
 }
 async function detect(requested='auto'){
  const m=source
  if(running)return
  running=true
  sync()
  try{
   await base.decode()
   if(source!==m)return
   const ratio=Math.min(1,1400/Math.max(...m.size))
   const canvas=document.createElement('canvas')
   const w=canvas.width=Math.max(1,Math.round(m.size[0]*ratio)),h=canvas.height=Math.max(1,Math.round(m.size[1]*ratio))
   const ctx=canvas.getContext('2d')
   ctx.drawImage(base,0,0,w,h)
   const pixels=ctx.getImageData(0,0,w,h).data
   const job=task=new Worker(parcelWorkerURL)
   job.onmessage=e=>{
    if(task!==job)return
    job.terminate();task=null
    if(m.autoBoxes||plots.length)remember()
    running=false;mode=requested;resolved=e.data.mode
    m.autoBoxes=e.data.boxes.map(ps=>ps.map(([x,y])=>[x*m.size[0],y*m.size[1]]))
    restoreAuto();sync()
   }
   job.onerror=()=>{if(task===job)fail()}
   job.postMessage({pixels,w,h,mode:requested},[pixels.buffer])
  }catch{if(source===m)fail()}
  function fail(){
   task?.terminate();task=null;running=false;status='自动提取失败，可手绘或重试';sync()
  }
 }
 function button(action,label,disabled=false,cls=''){
  return '<button class="'+cls+'" data-parcel="'+action+'" '+(disabled?'disabled':'')+'>'+label+'</button>'
 }
 function content(){
  const p=currentPlot(),best=largest(),pending=running
  if(running||tool)leaveEntry()
  else prepareEntries(plots,p)
  const ready=plots.filter(q=>fieldPlans.get(q)?.selected).length
  const hints={rect:'依次点击矩形的两个对角点。',poly:'逐点点击田块边缘，至少 3 点，完成后保存。',edit:'拖动白色顶点，点边中间的加号插入顶点，点击顶点可删除。'}
  if(tool)return '<h3>'+({rect:'绘制矩形',poly:'绘制多边形',edit:'修改田块 '+active})[tool]+'</h3><p>'+hints[tool]+'</p><div class="parcelTools">'+
    button('finish','保存边界',!valid(draft),'primary')+button('cancel','取消')+'</div>'+
    (tool!=='edit'?button('pop','撤回上一点',!draft.length):'')+'<small>'+draft.length+' 个顶点 · '+(valid(draft)?areaLabel({area:measure(draft)}):'请检查顶点数量和边界交叉')+'</small>'
  return '<div class="parcelTitle"><b>候选田块 · '+plots.length+'</b>'+button('reset',source.autoBoxes?'恢复自动结果':'自动提取',pending)+'</div>'+
   '<div class="parcelScales" role="group" aria-label="识别尺度"><span>识别尺度</span>'+Object.entries(scales).map(([key,label])=>button(key,label,pending,mode===key?'on':'')).join('')+'</div>'+
   '<small class="scaleHint">'+(mode==='auto'&&resolved?'当前采用'+scales[resolved]+' · ':'')+'切换尺度会重新提取，可撤销</small>'+
   '<div class="parcelTools">'+button('rect','＋ 矩形',pending)+button('poly','＋ 多边形',pending)+button('undo','撤销',!history.length||pending)+'</div>'+
   '<small>'+(running?'正在提取边界…':plots.length?'已定位入口 '+ready+' / '+plots.length+' · 点击地图或列表选田':status)+'</small>'+
   (p?'<div class="parcelSelection"><strong>田块 '+p.id+'　'+areaLabel(p)+'</strong><div class="parcelTools">'+button('main',p.id===main?'当前主田块':'设为主田块',p.id===main)+button('edit','修改边界')+button('remove','删除')+'</div></div>':'')+
   '<div class="parcelList">'+plots.map(q=>button(q.id,'<b>'+q.id+'</b><span>'+q.type+(q.partial?' · 临边':'')+(fieldPlans.get(q)?.selected?'':' · 待指定')+'</span><em>'+(q.id===main?'主田块':q===best?'推荐':'')+'</em><strong>'+areaLabel(q)+'</strong>',false,q.id===active?'chosen':'')).join('')+'</div>'+
   (entryPlan?entryPanel():'')+
   (p?button('export','导出所选边界 · '+(coordinates(source)?'GeoJSON':'像素 JSON'),pending,'secondary'):'')+
   '<small>临边田块可能不完整。请检查田埂、道路、水渠和障碍物，边界仅供规划准备。</small>'
 }
 function footer(){
  if(entryPlan?.route)return '<button class="primary" id="exportEntry">导出路径预览 JSON</button>'
  if(entryPlan?.worker)return '<button class="primary" id="stopHarvest"><span aria-hidden="true">■</span> 停止计算</button>'
  if(entryPlan)return '<button class="primary" id="planHarvest" data-stage="3" '+(canHarvest()?'':'disabled')+'>生成全田收割路径 →</button>'
  return '<button id="planHarvest" class="primary" disabled>'+(tool?'请先保存或取消边界编辑':running?'正在提取边界…':'请选择田块')+'</button>'
 }
 function sync(){
  if(!enabled())return
  const box=$('#parcelControls')
  if(!box)return
  const top=box.querySelector('.parcelList')?.scrollTop||0
  box.innerHTML=content()
  if(running)box.querySelectorAll('button').forEach(b=>b.disabled=true)
  const list=box.querySelector('.parcelList')
  if(list)list.scrollTop=top
  $('footer button:last-child').outerHTML=footer()
  $('#caption').innerHTML=icon('layers')+'田界与入田口<span>'+(tool?'编辑边界':active?'田块 '+active:'选择田块')+'</span>'
  renderMap();refreshMonitor();refreshTechnology();scheduleAxes()
 }
 function routePanel(){
  if(source!==mosaic){
   reset();source=mosaic;detect()
  }
  return '<h2>田块边界与入田口</h2><div id="parcelControls">'+content()+'</div>'
 }
 function frame(){
  const r=scene.getBoundingClientRect(),m=map.getBoundingClientRect()
  return {l:r.left-m.left,t:r.top-m.top,sx:r.width/source.size[0],sy:r.height/source.size[1]}
 }
 function renderMap(){
  svg.style.display=enabled()?'block':'none'
  if(!enabled()||source!==mosaic){grab=null;return}
  if(entryPlan?.route||entryPlan?.worker){
   svg.innerHTML=entryOverlay(frame())
   updateRouteVehicle()
   return
  }
  const {l,t,sx,sy}=frame()
  const screen=([u,v])=>[l+u*sx,t+v*sy]
  const tags=[]
  for(const p of plots){
   if(tool==='edit'&&p.id===active)continue
   const pts=p.ps.map(screen)
   const [cx,cy]=pts.reduce(([x,y],[u,v])=>[x+u/pts.length,y+v/pts.length],[0,0])
   const color=p.id===active?'#ffdb68':p.id===main?'#b5fc88':'#63ffed'
   tags.push(`<g data-plot="${p.id}" opacity="${tool?0.4:1}"><polygon points="${pts.join(' ')}" stroke="${color}" stroke-width="${p.id===active?1.7:1.15}" stroke-opacity="${p.id===active ? .85 : .57}" fill="${color}" fill-opacity="${p.id===active ? .1 : .018}"/><circle cx="${cx}" cy="${cy}" r="13" fill="${color}" stroke="#103d34"/><text x="${cx}" y="${cy+4}">${p.id}</text></g>`)
  }
  if(entryPlan){
   for(const p of plots){
    const gate=fieldPlans.get(p)?.selected
    if(p.id===active||!gate)continue
    const [u,v]=screen(gate.point)
    tags.push(`<g data-plot="${p.id}" data-entrance="${p.id}"><title>田块 ${p.id} · 入田口 ${gate.label}</title><circle cx="${u}" cy="${v}" r="5.5" fill="#ffc552" stroke="#163d36" stroke-width="1.5"/></g>`)
   }
   tags.push(entryOverlay({l,t,sx,sy}))
  }
  if(tool&&draft.length){
   const pts=draft.map(screen)
   tags.push('<polygon points="'+pts.join(' ')+'" stroke="#ffda56" stroke-width="3" fill="#ffe67633"/>')
   pts.forEach(([x,y],i)=>{
    const [u,v]=pts[(i+1)%pts.length]
    if(tool==='edit'&&Math.hypot(x-u,y-v)>42)tags.push(`<g data-insert="${i}"><circle cx="${(x+u)/2}" cy="${(y+v)/2}" r="8" fill="#8ef1cd"/><text x="${(x+u)/2}" y="${(y+v)/2+4}">+</text></g>`)
    tags.push(`<circle data-vertex="${i}" cx="${x}" cy="${y}" r="7" fill="white" stroke="#087c58" stroke-width="2"/>`)
   })
  }
  svg.innerHTML=tags.join('')
 }
 function at(e){
  const r=scene.getBoundingClientRect()
  return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height].map((v,k)=>Math.max(0,Math.min(1,v))*source.size[k])
 }
 function select(id){
  active=id;sync()
  const el=$('.parcelList .chosen')
  if(el)el.scrollIntoView({block:'nearest'})
 }
 function exportPlot(){
  const p=currentPlot(),geo=coordinates(source)
  let data={id:p.id,units:'pixel',size:source.size,points:p.ps,machineControl:false}
  if(geo){
   const ring=p.ps.map(geo.lonlat)
   if(signed(ring)<0)ring.reverse()
   ring.push(ring[0])
   data={type:'Feature',properties:{fieldId:p.id,main:p.id===main,areaM2:p.area,utmEPSG:geo.code,machineControl:false},geometry:{type:'Polygon',coordinates:[ring]}}
  }
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
  a.download='field-'+p.id+(geo?'.geojson':'.json');a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 document.addEventListener('click',e=>{
  const action=e.target.closest('[data-parcel]')?.dataset.parcel
  if(!action||!enabled()||running)return
  if(Object.hasOwn(scales,action)){
   if(action!==mode)detect(action)
   return
  }
  if(+action)return select(+action)
  if(action==='export')return exportPlot()
  if(action==='undo'){
   const old=history.pop()
   if(old){
    plots=old.plots;active=old.active;main=old.main;next=old.next
    source.autoBoxes=old.boxes;mode=old.mode;resolved=old.resolved;status=old.status
   }
  }else if(action==='cancel'){tool='';draft=[]}
  else if(action==='pop'){if(tool==='rect'&&draft.length===4)draft.length=1;else draft.pop()}
  else if(['edit','rect','poly'].includes(action)){
   tool=action;draft=action==='edit'?structuredClone(currentPlot().ps):[]
  }else if(action==='reset'&&!source.autoBoxes)detect(mode)
  else{
   remember()
   if(action==='main')main=active
   if(action==='reset')restoreAuto()
   if(action==='remove'){
    plots=plots.filter(p=>p.id!==active)
    if(main===active)main=largest()?.id||0
    active=main
   }
   if(action==='finish'){
    const q=plot(draft,tool==='edit'?'已修改':'手绘')
    if(tool==='edit'){next--;q.id=active;plots[plots.indexOf(currentPlot())]=q}
    else{plots.push(q);active=q.id;if(!main)main=active}
    tool='';draft=[];status='边界已更新'
   }
  }
  sync()
 })
 map.addEventListener('pointerdown',e=>{
  if(entryPlan?.worker||entryPlan?.route||entryPlan?.manual||e.target.closest('[data-gate]')||!enabled()||running||e.button!==0||e.target.closest('button,input,#monitor,#technology,#mini,#caption,#strip'))return
  const target=e.target.closest('[data-vertex],[data-insert],[data-plot]')?.dataset||{}
  const r=scene.getBoundingClientRect()
  const inside=e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom
  if(grab||(!inside&&target.vertex==null))return
  if(tool==='edit'&&target.vertex==null&&target.insert==null)return
  if(tool==='rect'&&draft.length===4)return
  if(!tool&&(!target.plot||Number(target.plot)===active))return
  e.stopImmediatePropagation()
  map.setPointerCapture(e.pointerId)
  grab={...target,x:e.clientX,y:e.clientY,id:e.pointerId,origin:at(e),moved:false}
 },true)
 map.addEventListener('pointermove',e=>{
  if(!grab||grab.id!==e.pointerId)return
  const g=grab
  if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)g.moved=true
  if(!g.moved)return
  if(tool==='edit'&&g.vertex!=null){draft[+g.vertex]=at(e);renderMap()}
  else if(tool==='rect'&&!draft.length)draft=[g.origin]
  else if(!tool){x+=e.clientX-g.x;y+=e.clientY-g.y;g.x=e.clientX;g.y=e.clientY;position()}
 })
 map.addEventListener('pointerup',e=>{
  if(!grab||grab.id!==e.pointerId)return
  const g=grab;grab=null
  if(!tool){if(!g.moved)select(+g.plot);return}
  const p=at(e)
  if(tool==='rect'){
   if(draft.length===1){
    const [a,b]=draft[0]
    draft=[[a,b],[p[0],b],p,[a,p[1]]]
   }else draft=[p]
  }else if(tool==='poly'){
   if(!g.moved&&g.vertex==null)draft.push(p)
  }else if(!g.moved){
   if(g.insert!=null)draft.splice(+g.insert+1,0,p)
   else if(draft.length>3)draft.splice(+g.vertex,1)
  }
  sync()
 })
 map.addEventListener('lostpointercapture',e=>{if(grab?.id===e.pointerId)grab=null})
 return {reset,routePanel,footer,renderMap,sync,info:()=>({count:plots.length,main,status:running?'正在提取田块':status,working:running,mode,resolved})}
}

