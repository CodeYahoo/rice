// Entry review uses DOM pixels. The coverage worker operates in UTM metres.
let entryPlan=null
const entrySettings={machine:'4LBZ-172B(PRO888GM)',cutWidthM:1.72,machineWidthM:2.10,
 reverseAllowed:true,paced:true,laps:2,pattern:'inward',narrowPattern:'alternating',smallM2:1,directionWeight:.5,
 preference:['with','side','against']}
function leaveEntry(){
 stopRouteReplay()
 if(entryPlan){
  entryPlan.worker?.terminate()
  delete entryPlan.worker;delete entryPlan.status;delete entryPlan.route;delete entryPlan.history
 }
 entryPlan=null;arrowHits=[]
}
function plotRows(ps,y){
 const xs=[]
 for(let i=0;i<ps.length;i++){
  const [x1,y1]=ps[i],[x2,y2]=ps[(i+1)%ps.length]
  if((y1>y)!==(y2>y))xs.push(x1+(x2-x1)*(y-y1)/(y2-y1))
 }
 return xs.sort((a,b)=>a-b)
}
function withinPlot(ps,[x,y]){
 return plotRows(ps,y).filter(a=>a<=x).length%2===1
}
function ringArea(ps){
 const [u,v]=ps[0]
 return ps.reduce((sum,[x,y],i)=>{
  const [a,b]=ps[(i+1)%ps.length]
  return sum+(x-u)*(b-v)-(y-v)*(a-u)
 },0)/2
}
function clipLodging(s,ps,geo){
 const patches=[],directions=[],axes=[],origins=new Map()
 const xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1])
 const left=Math.floor(Math.min(...xs)),top=Math.floor(Math.min(...ys))
 const right=Math.ceil(Math.max(...xs)),bottom=Math.ceil(Math.max(...ys))
 const cache=new Map()
 for(const original of s.patches){
  const [a,b,c,d]=original.box,x=Math.max(a,left),y=Math.max(b,top)
  const w=Math.min(c,right)-x,h=Math.min(d,bottom)-y
  if(w<=0||h<=0)continue
  // Intersect odd-even scanline intervals. Re-vectorize to preserve holes
  // and split any disconnected fragments of a patch at the field boundary.
  const edges=new Map()
  for(const ring of original.rings)for(let j=0,k=ring.length-2;j<ring.length;k=j,j+=2){
   if(ring[j]!==ring[k])continue
   const y1=Math.max(y,Math.min(ring[j+1],ring[k+1])),y2=Math.min(y+h,Math.max(ring[j+1],ring[k+1]))
   if(y1>=y2)continue
   for(const v of [y1,y2]){
    if(!edges.has(v))edges.set(v,[])
    edges.get(v).push(ring[j])
   }
  }
  const mask=new Uint8Array(w*h),active=new Set()
  let lines=[],count=0
  for(let v=y;v<y+h;v++){
   if(edges.has(v)){
    for(const z of edges.get(v))if(active.has(z))active.delete(z);else active.add(z)
    lines=[...active].sort((u,v)=>u-v)
   }
   if(!lines.length)continue
   if(!cache.has(v))cache.set(v,plotRows(ps,v+.5).map(n=>Math.ceil(n-.5)))
   const bounds=cache.get(v)
   for(let k=0;k<lines.length;k+=2)for(let j=0;j<bounds.length;j+=2){
    const lo=Math.max(lines[k],bounds[j],x),hi=Math.min(lines[k+1],bounds[j+1],x+w)
    if(hi<=lo)continue
    count+=hi-lo
    mask.fill(1,(v-y)*w+lo-x,(v-y)*w+hi-x)
   }
  }
  if(!count)continue
  for(const part of vectorize(mask,w,h,count)){
   part.originalId=original.id;part.id=patches.length+1;part.samples=[]
   part.box=part.box.map((z,i)=>z+(i%2?y:x))
   for(const r of part.rings)for(let i=0;i<r.length;i+=2){r[i]+=x;r[i+1]+=y}
   if(geo)part.areaM2=Math.abs(part.rings.reduce((sum,r)=>{
    const pts=[]
    for(let k=0;k<r.length;k+=2)pts.push(geo.utm([r[k],r[k+1]]))
    return sum+ringArea(pts)
   },0))
   patches.push(part)
  }
 }
 const find=patchIndex(patches)
 let n=0
 for(const tile of s.axes){
  const row=[]
  for(let i=0;i<tile.length;i+=5){
   const original=s.directions[n++]
   if(original.score<minCoherence)continue
   const part=find(original.x,original.y)
   if(!part)continue
   const sample={...original,originalId:original.patchId,patchId:part.id}
   origins.set(sample,original);directions.push(sample);part.samples.push(sample)
   row.push(...tile.subarray(i,i+5))
  }
  axes.push(new Float32Array(row))
 }
 return {source:s.source,model:s.model,field:true,patches,patchAt:find,directions,axes,origins}
}
function nearestEdge(ps,p){
 let best=null
 ps.forEach(([x,y],i)=>{
  const [a,b]=ps[(i+1)%ps.length],u=a-x,v=b-y
  const k=Math.max(0,Math.min(1,((p[0]-x)*u+(p[1]-y)*v)/(u*u+v*v)))
  const point=[x+u*k,y+v*k],dist=Math.hypot(p[0]-point[0],p[1]-point[1])
  if(!best||dist<best.dist)best={point,dist,edge:i}
 })
 return best
}
const entranceImages=new WeakMap()
function roadImage(){
 if(entranceImages.has(mosaic))return entranceImages.get(mosaic)
 const [W,H]=mosaic.size,ratio=Math.min(1,1600/Math.max(W,H))
 const c=document.createElement('canvas')
 c.width=Math.round(W*ratio);c.height=Math.round(H*ratio)
 const ctx=c.getContext('2d');ctx.drawImage(base,0,0,c.width,c.height)
 const rgb=ctx.getImageData(0,0,c.width,c.height).data
 const road=([x,y])=>{
  if(x<0||y<0||x>=W||y>=H)return 0
  const i=4*(Math.floor(y*c.height/H)*c.width+Math.floor(x*c.width/W))
  const r=rgb[i],g=rgb[i+1],b=rgb[i+2]
  return rgb[i+3]>170&&Math.max(r,g,b)-Math.min(r,g,b)<38&&g>106?Math.min(1,(g-106)/75):0
 }
 entranceImages.set(mosaic,road)
 return road
}
function recommendEntries(ps,scan,geo){
 const [W,H]=mosaic.size,road=roadImage()
 const candidates=[],sign=Math.sign(ringArea(ps))
 const measure=geo?1/Math.hypot(...geo.utm([1,0]).map((n,i)=>n-geo.utm([0,0])[i])):0
 const share=measure?reachableShare(ps,scan,measure):()=>1
 for(let i=0;i<ps.length;i++){
  const [x,y]=ps[i],[a,b]=ps[(i+1)%ps.length],len=Math.hypot(a-x,b-y)
  const dx=(a-x)/len,dy=(b-y)/len
  const distance=(u,v)=>Math.hypot(...u.map((z,k)=>z-v[k]))
  const step=geo?len/distance(geo.utm([x,y]),geo.utm([a,b])):Math.min(W,H)/100
  const num=Math.min(300,Math.floor(len/step))
  for(let k=2;k<=num-2;k++){
   const point=[x+(a-x)*k/num,y+(b-y)*k/num]
   const at=(lateral,deep)=>[point[0]+step*(dx*lateral-sign*dy*deep),point[1]+step*(dy*lateral+sign*dx*deep)]
   let access=0,risk=0,space=0
   for(let j=-3;j<=3;j++){
    let score=0
    for(let z=.5;z<=8;z+=.5)score=Math.max(score,(road(at(j,-z))+road(at(j,-z-.6)))/2*(1-z*.055))
    access+=score/7
   }
   for(const j of [-1.05,0,1.05])for(let z=1;z<=6;z++){
    const q=at(j,z)
    if(withinPlot(ps,q))space++
    if(scan?.patchAt(...q))risk++
   }
   if(space<16)continue
   const reach=share(at(0,1.6))
   candidates.push({point,edge:i,step,access,risk,reach,score:reach*1.6+access+Math.min(1,Math.min(k,num-k)/7)*.1-risk/12})
  }
 }
 const ranked=candidates.sort((a,b)=>b.score-a.score),chosen=[]
 for(const item of ranked){
  if(chosen.some(q=>Math.hypot(q.point[0]-item.point[0],q.point[1]-item.point[1])<item.step*14))continue
  if(chosen.length&&item.access<.12&&item.reach<.5)continue
  chosen.push({...item,label:'ABC'[chosen.length]})
  if(chosen.length===3)break
 }
 return chosen
}
// Only coordinate-free example strips get a local simulation frame.
function planningFrame(m){
 const actual=coordinates(m)
 if(actual||!m.relative)return actual
 if(!m.simulation){
  const widths=(m.autoBoxes||[]).map(ps=>Math.min(...ps.map(([x,y],i)=>{
   const [u,v]=ps[(i+1)%ps.length]
   return Math.hypot(u-x,v-y)
  }))).filter(w=>w>0).sort((a,b)=>a-b)
  const n=widths.length
  const span=n?(widths[(n-1)>>1]+widths[n>>1])/2:m.size[0]
  const reference=n?30:60
  m.simulation={reference,span,basis:n?'候选田块短边中位数':'拼接图宽度',auto:+(reference/span).toFixed(6)}
 }
 const sim=m.simulation,gsd=sim.override??sim.auto
 return {virtual:true,gsd,utm:([x,y])=>[x*gsd,(m.size[1]-y)*gsd],pixel:([x,y])=>[x/gsd,m.size[1]-y/gsd]}
}
function scaleInfo(geo,editable){
 if(!geo?.virtual)return ''
 const m=mosaic.simulation
 return `<div class="gateWarning"><b>虚拟坐标 · 近似模拟值</b>
 ${editable?`<label>模拟 GSD (cm/px)<input type="number" step="any" min="0.01" max="100" id="simScale" value="${+(100*geo.gsd).toFixed(4)}"></label>
 <p>假设${m.basis}为 ${m.reference} m，按 ${Math.round(m.span)} px 推算。可修改后按回车应用。</p>
 ${m.override?'<button id="autoScale">恢复自动估算</button>':''}`:`<p>模拟 GSD ${(100*geo.gsd).toFixed(3)} cm/px，距离与面积仅供演示。</p>`}</div>`
}
const fieldPlans=new WeakMap()
function prepareEntries(plots,active){
 const geo=planningFrame(mosaic)
 const state=scanState?.complete&&scanState.patches&&scanState.source===mosaic&&scanState.model===model?scanState:null
 let selectedPlan=null
 for(const plot of plots){
  let plan=fieldPlans.get(plot)
  if(!plan||plan.state!==state||plan.threshold!==minCoherence||plan.geo?.gsd!==geo?.gsd||plan.small!==entrySettings.smallM2){
   try{
    const scan=state?clipLodging(state,plot.ps,geo):null
    const options=recommendEntries(plot.ps,scan,geo)
    const saved=plot.entry?.label==='手'?plot.entry:options.find(o=>o.point.every((v,i)=>v===plot.entry?.point[i]))
    plan={plot,geo,scan,options,selected:saved||options[0]||null,manual:false,state,threshold:minCoherence,small:entrySettings.smallM2}
    fieldPlans.set(plot,plan)
   }catch(e){console.error(e);fieldPlans.delete(plot);continue}
  }
  if(plot===active)selectedPlan=plan
 }
 if(entryPlan!==selectedPlan){
  leaveEntry()
  entryPlan=selectedPlan
  if(entryPlan)entryPlan.manual=false
 }
 // Refresh any arrow edits made on the full DOM or an overlapping field.
 if(entryPlan?.scan)for(const [sample,origin] of entryPlan.scan.origins){
  sample.reversed=origin.reversed;sample.gridBearing=origin.gridBearing
 }
}
function fitEntry(){
 const ps=entryPlan.plot.ps,xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1])
 const a=Math.min(...xs),b=Math.max(...xs),d=Math.min(...ys),e=Math.max(...ys)
 reset(true)
 const wide=map.clientWidth>880
 const available=wide?map.clientWidth-$('#monitor').offsetWidth-$('#technology').offsetWidth-105:map.clientWidth*.82
 zoom=Math.min(32,available*mosaic.size[0]/(w*(b-a)),.77*map.clientHeight*mosaic.size[1]/(h*(e-d)))
 x=(.5-(a+b)/2/mosaic.size[0])*w*zoom+(wide?($('#monitor').offsetWidth-$('#technology').offsetWidth)/2:0)
 y=(.5-(d+e)/2/mosaic.size[1])*h*zoom
 position()
}
function entryOverlay({l,t,sx,sy}){
 const {plot,options,selected,manual}=entryPlan
 const screen=([x,y])=>[l+x*sx,t+y*sy]
 const boundary=entryPlan.route?.hidden.has('boundary')?'':'<polygon data-field-outline fill="none" points="'+plot.ps.map(screen).join(' ')+'" stroke="'+(manual?'white':entryPlan.route?'#ff494d':'#ffe07a')+'" stroke-width="1.35" stroke-dasharray="5 4"/>'
 if(entryPlan.route)return boundary+harvestOverlay(screen,sx)
 return boundary+[...options,...(selected?.label==='手'?[selected]:[])].map(o=>{
  const [x,y]=screen(o.point),on=selected?.label===o.label
  return gateIcon(o.label,x,y,on)
 }).join('')
}
function entryStats(){
 const {scan,geo}=entryPlan
 if(!scan)return '<p>未获取整图倒伏结果。请回第二步完成识别，当前仅按影像推荐。</p>'
 const small=geo?scan.patches.filter(p=>p.areaM2<entrySettings.smallM2):[]
 const area=scan.patches.reduce((a,p)=>a+(geo?p.areaM2:p.pixels),0)
 return `<b>田内倒伏 · ${scan.patches.length} 块</b><p>${geo?area.toFixed(1)+' m²':area+' px²'} · ${scan.directions.length} 个方向点</p>
 <p>${geo?small.length+' 块低于阈值，可随正常稻收割':'无地理尺度，无法按平方米分类'}</p>
 <p>点击黄色箭头反向 180°，蓝色为已反转。放大可查看更多。</p>`
}
function entryPanel(){
 if(entryPlan.status||entryPlan.route)return harvestPanel()
 const {plot,options,selected,manual,geo}=entryPlan
 const point=selected?.point
 const label=point?(geo?.virtual?geo.utm(point).map(n=>n.toFixed(2)).join(', ')+' m（模拟）':geo?geo.lonlat(point).map(n=>n.toFixed(7)).join('°, ')+'°':point.map(n=>n.toFixed(1)).join(', ')+' px'):'请在田边指定'
 const hint=selected?.label==='手'?'人工指定':selected?.access>.25?'外侧有疑似道路':'道路特征弱'
 return `<div id="entryPanel"><div class="parcelTitle"><b>田块 ${plot.id} · 入田口</b><button data-entry="fit">定位田块</button></div>
 <div class="gateOptions">${options.map(o=>`<button data-entry="${o.label}" class="${o.label===selected?.label?'on':''}">${o.label}${o.label==='A'?' 推荐':''}</button>`).join('')}</div>
 <div class="parcelTools"><button data-entry="manual">${manual?'取消指定 · 请点击田边':'手动指定入田口'}</button><button data-entry="overview">查看全田</button></div>
 <p>${point?hint+' · 第 '+(selected.edge+1)+' 条边':''}</p><strong>${label}</strong>
 <p class="gateWarning">候选位置须现场确认净宽、高差、承载和水渠，不能直接用于导航。</p>
 <label>分阶段演示 <input type="checkbox" id="paced" ${entrySettings.paced?'checked':''}></label>
 <label>开边圈数 <select id="laps">${[1,2,3].map(n=>`<option ${n===entrySettings.laps?'selected':''} value="${n}">${n} 圈</option>`).join('')}</select></label>
 ${scaleInfo(geo,true)}<div id="entryStats">${entryStats()}</div>
 <b>久保田 PRO888GM · 半喂入</b>
 <p>割幅 1.72 m · 机宽 2.10 m · 允许倒车</p>
 <label>小斑块阈值 (m²)<input id="smallArea" type="number" min="0" step="any" value="${entrySettings.smallM2}" ${geo?'':'disabled'}></label>
 <label>方向优先级 <output id="priority">${Math.round(entrySettings.directionWeight*100)}%</output></label>
 <input type="range" id="weight" aria-label="方向优先级" min="0" max="100" value="${Math.round(entrySettings.directionWeight*100)}">
 <div class="scanRow"><small>减少空驶</small><small>顺收优先</small></div>
 <p>${!geo?'请使用有坐标的 DOM 规划米制路径。':!entryPlan.scan?'请先完成第二步倒伏识别。':'正常稻收完后处理大斑块。优先级越高，越偏向顺收；调低可减少空驶。'}</p><button class="secondary" id="exportEntry" ${!selected||manual?'disabled':''}>导出规划准备数据</button></div>`
}
function entryData(){
 const {plot,scan,selected,geo}=entryPlan
 const data={machineControl:false,fieldId:plot.id,settings:{...entrySettings,smallM2:geo?entrySettings.smallM2:null},
  size:mosaic.size,fieldPixels:plot.ps,entry:{type:selected.label,edgeIndex:selected.edge,pixel:selected.point,requiresFieldCheck:true},
  detection:scan?{model:scan.model,threshold:minCoherence,patches:scan.patches.map(p=>({id:p.id,sourceId:p.originalId,pixels:p.pixels,areaM2:p.areaM2,
   small:geo?p.areaM2<entrySettings.smallM2:null,rings:p.rings.map(r=>Array.from(r))})),directions:scan.directions}:null}
 if(entryPlan.route)data.preview=entryPlan.route.data
 if(geo?.virtual){
  const m=mosaic.simulation
  data.simulated=true
  data.warning='虚拟坐标与近似模拟值，无真实地理定位，不可用于导航或实机控制'
  data.coordinateSystem={type:'LOCAL_SIMULATED',unit:'m',origin:'image bottom left',axes:['right','up'],
   gsdMPerPixel:geo.gsd,source:m.override?'manual':'assumed-reference',reference:m.basis,assumedMetres:m.reference,referencePixels:m.span}
  data.entry.localXY=geo.utm(selected.point)
  data.fieldLocalXY=plot.ps.map(geo.utm)
  if(data.preview)data.preview={...data.preview,simulated:true,segments:data.preview.segments.map(({utm,...rest})=>({...rest,localXY:utm}))}
 }else if(geo){
  data.simulated=false
  data.utmEPSG=geo.code;data.fieldLonLat=plot.ps.map(geo.lonlat)
  data.entry.lonLat=geo.lonlat(selected.point);data.entry.utm=geo.utm(selected.point)
  data.transform=mosaic.transform;data.sourceCRS=mosaic.crs
 }
 return data
}
function refreshEntry(){
 const scroll=panel.scrollTop
 $('#entryPanel').outerHTML=entryPanel();panel.scrollTop=scroll
 $('#planHarvest').disabled=!canHarvest()
 parcels.renderMap();scheduleAxes()
}
function chooseEntry(o){
 if(!o)return
 entryPlan.selected=o;entryPlan.plot.entry={...o};entryPlan.manual=false;refreshEntry()
}
panel.addEventListener('input',e=>{
 if(!entryPlan)return
 if(e.target.id==='smallArea'){
  if(!Number.isFinite(e.target.valueAsNumber)||e.target.valueAsNumber<0)return
  entrySettings.smallM2=e.target.valueAsNumber
  $('#entryStats').innerHTML=entryStats()
 }
 if(e.target.id==='weight'){
  entrySettings.directionWeight=e.target.valueAsNumber/100
  $('#priority').textContent=e.target.value+'%'
 }
})
panel.addEventListener('change',e=>{
 if(e.target.id==='simScale'&&entryPlan?.geo?.virtual){
  if(!e.target.value||!e.target.validity.valid){e.target.value=+(entryPlan.geo.gsd*100).toFixed(4);tell('请输入 0.01～100 cm/px');return}
  mosaic.simulation.override=e.target.valueAsNumber/100
  parcels.sync()
 }
 if(e.target.id==='paced')entrySettings.paced=e.target.checked
 if(e.target.id==='laps')entrySettings.laps=Number(e.target.value)
 if(e.target.id==='smallArea'){e.target.value=entrySettings.smallM2;parcels.sync()}
})
document.addEventListener('click',e=>{
 if(!entryPlan)return
 const button=e.target.closest('button')
 if(!button)return
 if(button.id==='autoScale'){delete mosaic.simulation.override;parcels.sync();return}
 if(button.id==='stopHarvest'&&entryPlan.worker){
  entryPlan.worker.terminate()
  delete entryPlan.worker;delete entryPlan.status;delete entryPlan.history
  render();panel.scrollTop=0;tell('已停止计算，保留入田口和规划参数。')
  return
 }
 if(button.id==='planHarvest')return runHarvest()
 if(button.id==='reviewEntry'){stopRouteReplay();delete entryPlan.route;render();reset(true);panel.scrollTop=0;return}
 if(button.id==='exportEntry'&&entryPlan.selected&&!entryPlan.manual){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(entryData())],{type:'application/json'}))
  a.download=(entryPlan.geo?.virtual?'simulated-field-':'field-')+entryPlan.plot.id+(entryPlan.route?'-coverage.json':'-preparation.json');a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);return
 }
 const value=button.dataset.entry
 if(value==='overview'){reset(true);return}
 if(value==='fit')return fitEntry()
 if(value==='manual'){entryPlan.manual=!entryPlan.manual;refreshEntry();return}
 if(value)chooseEntry(entryPlan.options.find(o=>o.label===value))
})
function reverseDirection(sample){
 const origin=entryPlan?.scan?.origins.get(sample)||sample
 if(!origin.directed)return tell('该点为双向主轴，无法直接反转')
 origin.reversed=!origin.reversed
 if(origin.gridBearing!=null)origin.gridBearing=(origin.gridBearing+180)%360
 sample.gridBearing=origin.gridBearing;sample.reversed=origin.reversed
 scheduleAxes()
}
function hitDirection(clientX,clientY){
 const r=map.getBoundingClientRect(),x=clientX-r.left,y=clientY-r.top
 let target=null,best=9
 for(const a of arrowHits){
  if(x>a.limit)continue
  const u=x-a.u,v=y-a.v,c=Math.cos(a.theta),s=Math.sin(a.theta)
  const d=Math.hypot(Math.max(0,Math.abs(u*c+v*s)-a.length),v*c-u*s)
  if(d<best){best=d;target=a.sample}
 }
 return target
}
let entryPress=null
map.addEventListener('pointerdown',e=>{
 if(e.button!==0||e.target.closest('button,input,#monitor,#technology,#mini,#caption,#strip,#coordinateBar'))return
 if(entryPlan?.worker||entryPlan?.route||(!entryPlan&&!scanVisible()))return
 const gate=e.target.closest('[data-gate]')?.dataset.gate
 const sample=hitDirection(e.clientX,e.clientY)
 if(!entryPlan?.manual&&!gate&&!sample)return
 entryPress={id:e.pointerId,x:e.clientX,y:e.clientY,gate,sample}
},true)
map.addEventListener('pointerup',e=>{
 const g=entryPress;entryPress=null
 if(!g||e.pointerId!==g.id||Math.hypot(e.clientX-g.x,e.clientY-g.y)>5)return
 if(entryPlan?.manual){
  const r=scene.getBoundingClientRect()
  const p=[(e.clientX-r.left)*mosaic.size[0]/r.width,(e.clientY-r.top)*mosaic.size[1]/r.height]
  const edge=nearestEdge(entryPlan.plot.ps,p)
  if(edge.dist*r.width/mosaic.size[0]>26)return tell('请点击所选田块边界附近')
  chooseEntry({...edge,label:'手'});return
 }
 if(g.gate&&entryPlan&&!entryPlan.route)return chooseEntry(entryPlan.options.find(o=>o.label===g.gate))
 if(g.sample)reverseDirection(g.sample)
},true)
map.addEventListener('pointercancel',()=>{entryPress=null})

const harvestKinds={head:['开边','#ffbd34'],inward:['向心回转','#53ffce'],finish:['往复补割','#f59bff'],bridge:['跨区开道','#ff9348'],lodged:['倒伏稻收割','#40bcff'],move:['转移','#ffffff']}
function canHarvest(){
 const p=entryPlan
 return p?.selected&&p.geo&&p.scan&&!p.manual&&!p.worker
}
const harvestStages=['田界与斑块栅格化','计算安全净距','分析入口可达范围','提取开边路径','生成向心回转线','安排往复补割','倒伏斑块定向收割','连接作业路径','统计全田覆盖率']
const stageNumber=i=>String(i+1).padStart(2,'0')
function dualMeters(status){
 return ['step','percent'].map((key,i)=>{
  const name=i?'总进度':'当前步骤',value=status[key]
  return `<div class="flowMeter ${key}"><div><span>${name}</span><b>${value}%</b></div><div role="progressbar" aria-label="${name}" aria-valuenow="${value}"><i style="width:${value}%"></i></div></div>`
 }).join('')
}
function logLine({i,detail}){
 return `<div class="flowLine"><span>${stageNumber(i)}</span><div><b>${harvestStages[i]}</b><small>${esc(detail)}</small></div></div>`
}
function logBox(plan){
 return `<div class="flowLog" tabindex="0" role="log" aria-label="已完成的计算步骤">${plan.history.map(logLine).join('')}</div>`
}
// Milliseconds for each stage in presentation mode.
const harvestDurations=[1150,1100,1150,960,850,680,830,540,400]
// Present only confirmed worker results. Animation time is separate from computeMs.
function presentHarvest(plan,finish){
 const queue=[],st=plan.status,pace=entrySettings.paced
 let running=false
 function play(){
  if(!queue.length||entryPlan!==plan||plan.status!==st)return
  running=true
  const {end,detail,partial,result}=queue.shift(),i=plan.history.length,from=st.percent
  Object.assign(st,{i,label:harvestStages[i],step:0})
  refreshMonitor()
  const start=performance.now()
  function tick(now){
   if(entryPlan!==plan||plan.status!==st)return
   const t=pace?Math.min(1,Math.max(0,(now-start)/harvestDurations[i])):1
   const f=t*t*(3-2*t)
   st.step=Math.floor(f*100)
   st.percent=Math.floor(from+(end-from)*f)
   for(const el of document.querySelectorAll('.flowMeter')){
    const val=el.classList.contains('step')?st.step:st.percent
    el.querySelector('b').textContent=val+'%'
    el.querySelector('i').style.width=val+'%'
    el.querySelector('[role=progressbar]').setAttribute('aria-valuenow',val)
   }
   if(t<1){requestAnimationFrame(tick);return}
   const box=$('.flowLog'),follow=box.scrollHeight-box.clientHeight-box.scrollTop<10
   plan.history.push({i,detail})
   if(partial){
    Object.assign(st.metrics,partial)
    const scroll=panel.scrollTop
    panel.innerHTML=harvestPanel();panel.scrollTop=scroll
   }
   box.insertAdjacentHTML('beforeend',logLine({i,detail}))
   $('.flowTitle span').textContent=(i+1)+' / '+harvestStages.length+' 已完成'
   if(follow)box.scrollTop=box.scrollHeight
   function advance(){
    if(entryPlan!==plan||plan.status!==st)return
    if(result){
     plan.route=result
     finish()
    }else{
     running=false
     if(pace)plan.worker.postMessage('next')
     else play()
    }
   }
   if(pace)setTimeout(advance,result?280:i<3?145:85)
   else advance()
  }
  tick(start)
 }
 return (end,detail,partial,result)=>{
  queue.push({end,detail,partial,result})
  if(!running)play()
 }
}
function runHarvest(){
 if(!canHarvest())return
 const plan=entryPlan,{plot,selected,scan,geo}=plan
 let worker
 function finish(error){
  if(entryPlan!==plan||worker!==plan.worker)return
  plan.worker?.terminate();delete plan.worker
  delete plan.status
  render()
  if(error)tell(error)
  else{
   panel.scrollTop=0
   fitEntry()
   const replay=plan.route.replay
   if(replay?.legs.length)playRoute(replay)
  }
 }
 try{
  const avoid=scan.patches.filter(p=>p.areaM2>=entrySettings.smallM2)
  worker=plan.worker=new Worker('harvest.js?v=59d1ce0df8')
  plan.history=[]
  plan.status={i:0,label:harvestStages[0],percent:0,step:0,metrics:{}}
  if($('#readout').hidden)$('#fold').click()
  render();panel.scrollTop=0
  const showProgress=presentHarvest(plan,finish)
  worker.onerror=()=>finish('路径计算失败，请检查浏览器或重新加载。')
  worker.onmessage=({data})=>{
   if(entryPlan!==plan||worker!==plan.worker)return
   if(data.progress)return showProgress(...data.progress)
   if(data.error)return finish(data.error)
   const paths=data.segments.map(seg=>({kind:seg.kind,phase:seg.phase,mode:seg.mode,patchId:seg.patchId,reverse:seg.direction==='reverse',ps:seg.utm.map(p=>geo.pixel(p,'utm'))}))
   showProgress(100,'预计覆盖 '+data.percent.toFixed(1)+'%，未覆盖约 '+data.missed.toFixed(1)+' m²',data,{data,paths,hidden:new Set(['lodged'])})
  }
  worker.postMessage({paced:entrySettings.paced,field:plot.ps.map(geo.utm),gate:geo.utm(selected.point),laps:entrySettings.laps,
   cut:entrySettings.cutWidthM,width:entrySettings.machineWidthM,
   directionWeight:entrySettings.directionWeight,
   lodging:avoid.map(p=>({id:p.id,angles:p.samples.filter(a=>a.directed).map(sample=>{
    const {x,y,axisDeg,reversed,score}=sample
    const theta=axisDeg*Math.PI/180
    const sign=outwardSign(x,y,theta,...mosaic.size)*(reversed?-1:1)
    const [u,v]=geo.utm([x,y]),[a,b]=geo.utm([x+sign*Math.cos(theta),y+sign*Math.sin(theta)])
    return [Math.atan2(b-v,a-u),score,[u,v]]
   })})),
   avoid:avoid.map(p=>p.rings.map(r=>{
    const ps=[]
    for(let i=0;i<r.length;i+=2)ps.push(geo.utm([r[i],r[i+1]]))
    return ps
   }))})
 }catch(e){finish(e.message)}
}
function harvestPanel(){
 const {route,status,plot,selected}=entryPlan
 const r=route?.data??status.metrics
 const metric=(key,unit,digits=0)=>r[key]==null?'<span class="awaitMetric">正在计算</span>':r[key].toFixed(digits)+unit
 const percent=part=>part.percent==null?'无目标':part.percent.toFixed(1)+'%'
 const stats={bridge:metric('bridgeLength',' m',1),lodged:metric('lodgedLength',' m',1),head:metric('completed',' 圈'),inward:metric('inner',' 层'),finish:metric('passes',' 趟'),move:metric('travel',' m',1)}
 const locked=status?'disabled':''
 return `<div id="entryPanel"><button id="reviewEntry" ${locked}>← 调整入田口与参数</button>
 <h2>田块 ${plot.id} · 收割路径</h2>
 ${route?replayControls(route):''}${scaleInfo(entryPlan.geo,false)}
 <div id="entryStats"><b>全田覆盖 ${metric('percent','%',1)}</b>
 <p>作业线 ${metric('length',' m',1)} · 转移 ${stats.move}</p>
 <p>目标 ${metric('area',' m²',1)} · 未覆盖约 ${metric('missed',' m²',1)}</p>
 ${route?`<p>正常稻 ${percent(r.normal)} · 倒伏区 ${percent(r.lodged)}</p>`:''}</div>
 ${route?`<details class="flowArchive"><summary>计算记录 · ${entryPlan.history.length} 步已完成</summary>${logBox(entryPlan)}</details>`:''}
 <p>入田口 ${selected.label} · 分区作业，定向收割 ${metric('avoid',' 块')} ≥ ${entrySettings.smallM2} m² 的倒伏区</p>
 ${Object.entries(harvestKinds).filter(([key])=>key!=='bridge'||r?.bridges).map(([key,[title,color]])=>`<label class="harvestKey"><input type="checkbox" ${(route?route.hidden.has(key):key==='lodged')?'':'checked'} ${locked} data-track="${key}" ><i style="background:${color}"></i>${title}<strong>${stats[key]}</strong></label>`).join('')}
 <label class="harvestKey"><input type="checkbox" ${route?.hidden.has('boundary')?'':'checked'} ${locked} data-track="boundary" ><i class="boundaryDash"></i>田块边界</label>
 ${route&&r.bridges?`<p>正常稻分为 ${r.regions} 个作业区，橙色线表示提前收割或通过狭窄区的 ${r.bridges} 条连接路径，需现场复核。</p>`:''}
 ${route&&r.blockedArea>0?`<p class="gateWarning">受田界净距限制，另有约 ${r.blockedArea.toFixed(1)} m² 车中心可用区域与入口隔离，请分区进田。</p>`:''}
 ${route&&r.avoid?`<div class="lodgedStats"><b>倒伏阶段 · ${r.planned} / ${r.avoid} 块已布线</b>
 <p>顺收 ${r.lodged.usage.with.toFixed(1)} m · 侧收 ${r.lodged.usage.side.toFixed(1)} m · 逆收 ${r.lodged.usage.against.toFixed(1)} m</p>
 <p>未覆盖约 ${r.lodged.missed.toFixed(1)} m²${r.lodged.undirected?' · '+r.lodged.undirected+' 块方向待核':''}</p>
 ${r.lodged.crossing?'<p class="gateWarning">'+r.lodged.crossing+' 段转移或调头可能经过未割倒伏区，需复核。</p>':''}
 ${r.planned<r.avoid?'<p class="gateWarning">部分斑块无法单独布线，请复核田界和机宽净距。</p>':''}
 </div>`:''}
 ${r.percent<80?'<p class="gateWarning">覆盖率偏低，倒伏区或狭窄通道可能隔断作业范围。可复核入口或分区规划。</p>':''}
 <p>白色虚线表示转移，橙红虚线表示倒车。圆点为起点，方点为终点。</p>
 ${route&&r.turns?.unresolved?'<p class="gateWarning">'+r.turns.unresolved+' 处空间受限或原路折返，未套用倒车模板，需复核。</p>':''}
 ${r.completed<entrySettings.laps?'<p class="gateWarning">可用空间不足，未完成全部开边圈数。</p>':''}
 <button class="secondary" data-entry="fit">定位所选田块</button>
 <b>久保田 PRO888GM · 割幅 1.72 m</b>
 <p>本地规划计算 ${metric('computeMs',' ms')}（不含演示停留）</p>
 <p>作业线间距约 1.61 m，覆盖率按割幅估算。勾选“倒伏稻收割”查看蓝色轨迹。隐藏图层不影响全程回放和导出。</p>
 <p class="gateWarning">仅供几何预览。进田、转弯、倒车及整车通过性需另行验证，不可直接下发。</p></div>`
}
panel.addEventListener('change',e=>{
 const key=e.target.dataset.track
 if(!key||!entryPlan?.route)return
 const hidden=entryPlan.route.hidden
 if(entryPlan.route.solo&&key!=='boundary'&&key!=='move'){
  entryPlan.route.solo=false
  $('#soloLodged').setAttribute('aria-pressed','false')
  $('#soloLodged').textContent='只看倒伏段'
 }
 if(e.target.checked)hidden.delete(key)
 else hidden.add(key)
 parcels.renderMap()
})
function harvestOverlay(screen,sx){
 const {route:{paths,hidden},selected}=entryPlan
 const solo=entryPlan.route.solo
 const shown=paths.filter(p=>(!solo||p.phase==='lodged')&&!hidden.has(p.kind)&&!hidden.has(p.phase))
 if(!shown.length)return ''
 const start=screen(shown[0].ps[0]),end=screen(shown.at(-1).ps.at(-1))
 const d={head:'',inward:'',finish:'',bridge:'',move:'',reverse:'',lodged:''}
 let arrows=''
 const markers=new Set()
 for(const {kind,ps,reverse} of shown){
  const pts=ps.map(screen)
  d[reverse?'reverse':kind]+='M'+pts.map(([x,y])=>x.toFixed(1)+' '+y.toFixed(1)).join('L')
  if(kind==='move'||reverse)continue
  let longest=35,marker=''
  for(let i=1;i<pts.length;i++){
   const [x,y]=pts[i-1],[u,v]=pts[i],len=Math.hypot(x-u,y-v)
   if(len>longest){
    longest=len
    marker=`<path transform="translate(${(x+u)/2} ${(y+v)/2}) rotate(${Math.atan2(v-y,u-x)*180/Math.PI})" d="M5 0L-4 -3L-4 3Z" stroke="#13352e" stroke-width=".7" fill="${harvestKinds[kind][1]}"/>`
   }
  }
  const mid=pts[Math.floor(pts.length/2)]
  const cell=Math.floor(mid[0]/14)+','+Math.floor(mid[1]/14)
  if(kind!=='lodged'||!markers.has(cell)){
   arrows+=marker
   if(marker)markers.add(cell)
  }
 }
 const [a,b]=screen(selected.point)
 return Object.entries(d).map(([kind,path])=>{
  if(!path)return ''
  const width=kind==='lodged'?Math.min(3,Math.max(1,entrySettings.cutWidthM/(entryPlan.geo.gsd||Math.abs(mosaic.transform?.[1])||.04)*sx*.46)):kind==='head'||kind==='reverse'?2.4:1.65
  const dash=kind==='reverse'?'stroke-dasharray="4 2"':kind==='move'?'stroke-dasharray="4 3"':''
  return `<path d="${path}" fill="none" stroke="#032d28" stroke-opacity=".55" stroke-width="${width+1.5}" ${dash}/><path d="${path}" fill="none" stroke="${kind==='reverse'?'#ff6944':harvestKinds[kind][1]}" stroke-width="${width}" stroke-linejoin="round" ${dash}/>`
 }).join('')+arrows+`<circle cx="${start[0]}" cy="${start[1]}" r="5" fill="#ffbd34" stroke="#14392f"/><rect x="${end[0]-4}" y="${end[1]-4}" width="8" height="8" fill="white" stroke="#14392f"/>`+`<g id="routeGate" style="pointer-events:none">${gateIcon(selected.label,a,b,true,true)}</g>`
}

// Compact side view with a tracked chassis, glazed cab and rice header.
function gateIcon(label,x,y,on,final=false){
 const k=final ? .74 : 1
 return `<g ${final?'style="pointer-events:none"':'data-gate="'+label+'"'} opacity="${on?1:.5}" transform="translate(${x} ${y})">
 <title>久保田 PRO888GM · 入田口 ${label}${on?'（已选）':''}</title>
 <circle r="4" stroke="#073b32" stroke-width="1.5" fill="#fff"/>
 <g transform="scale(${k}) translate(0 -26)" stroke-linejoin="round" stroke-linecap="round">
 <path fill="${on?'#ffdc75':'#fff'}" stroke="#11362f" stroke-width="1.6" d="M-18-18H18Q26-18 26-10V9Q26 17 18 17H5L0 23L-5 17H-18Q-26 17-26 9V-10Q-26-18-18-18Z"/>
 <g stroke="#173632" stroke-width="1.2">
 <rect x="-18" y="4" width="30" height="10" rx="5" fill="#21302e"/>
 <path d="M-14 9H7" stroke="#8da9a4" stroke-width="6" stroke-dasharray="2 1"/>
 <path d="M-20-9H-1V5H-17L-20 0Z" fill="#fc5329"/>
 <path d="M-20-9H-2V-5H-20Z" fill="#fff"/>
 <path d="M-2 5V-13H9L13 0V5Z" fill="#ea4622"/>
 <path d="M0-11H8L10-2H0Z" fill="#216078"/><path d="M1-5L6-10" stroke="#adffff"/>
 <path d="M-4-13H10" stroke="#ba321c" stroke-width="3"/>
 <path d="M10 3L16-4L20-3L16 6L23 10L11 9Z" fill="#f7f9e9"/>
 <path d="M13 5L18-3M15 8L23 10" stroke="#ee4520" stroke-width="2"/>
 </g><text x="-10" y="3" style="font:bold 5px Arial;fill:white">Kubota</text>
 <circle cx="-21" cy="-14" r="9" fill="#103d34" stroke="white"/><text x="-21" y="-10" style="fill:white">${label}</text>
 </g></g>`
}

// Approximate access before selecting an entrance. The worker still checks
// the selected entrance on its finer metric grid, including the entry leg.
function reachableShare(ps,scan,pxPerM){
 if(!scan?.patches.length)return ()=>1
 const xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1])
 const left=Math.min(...xs),top=Math.min(...ys)
 const w=Math.max(...xs)-left,h=Math.max(...ys)-top
 const scale=Math.min(5/pxPerM,1050/Math.max(w,h))
 const canvas=document.createElement('canvas')
 const W=canvas.width=Math.ceil(w*scale)+6,H=canvas.height=Math.ceil(h*scale)+6
 const ctx=canvas.getContext('2d')
 ctx.setTransform(scale,0,0,scale,3-left*scale,3-top*scale)
 ctx.lineWidth=(entrySettings.machineWidthM+.25)*pxPerM
 ctx.lineJoin='round'
 ctx.beginPath()
 for(const p of ps)ctx.lineTo(...p)
 ctx.closePath();ctx.fill()
 ctx.globalCompositeOperation='destination-out';ctx.stroke()
 for(const patch of scan.patches){
  if(patch.areaM2<entrySettings.smallM2)continue
  ctx.beginPath()
  for(const ring of patch.rings){
   ctx.moveTo(ring[0],ring[1])
   for(let i=2;i<ring.length;i+=2)ctx.lineTo(ring[i],ring[i+1])
   ctx.closePath()
  }
  ctx.fill('evenodd');ctx.stroke()
 }
 const pixels=ctx.getImageData(0,0,W,H).data
 const area=new Int32Array(W*H),queue=new Int32Array(W*H)
 let max=1
 for(let i=0;i<area.length;i++)if(!area[i]&&pixels[i*4+3]>127){
  let tail=1
  area[i]=-1;queue[0]=i
  for(let j=0;j<tail;j++){
   const k=queue[j]
   for(const n of [k+1,k-1,k+W,k-W])if(!area[n]&&pixels[n*4+3]>127){area[n]=-1;queue[tail++]=n}
  }
  for(let j=0;j<tail;j++)area[queue[j]]=tail
  max=Math.max(max,tail)
 }
 return ([x,y])=>(area[Math.floor((y-top)*scale+3)*W+Math.floor((x-left)*scale+3)]||0)/max
}

// Playback uses the exact planned polyline, measured in its metric frame.
function replayControls(route){
 if(!route.replay){
  const legs=[]
  let total=0
  route.paths.forEach((path,i)=>{
   const metric=route.data.segments[i].utm
   for(let j=1;j<metric.length;j++){
    const len=Math.hypot(metric[j][0]-metric[j-1][0],metric[j][1]-metric[j-1][1])
    if(len<1e-8)continue
    legs.push({start:total,len,a:path.ps[j-1],b:path.ps[j],kind:path.kind,phase:path.phase,mode:path.mode,patchId:path.patchId,reverse:path.reverse})
    total+=len
   }
  })
  route.replay={legs,total,distance:0,playing:false,rate:16,frame:0,visible:false}
 }
 const r=route.replay
 return `<div id="routePlayer"><div class="replayRow"><b>车辆轨迹回放</b><strong id="routePhase">待播放</strong></div>
 <input id="routeSeek" type="range" min="0" max="${r.total}" step="any" value="${r.distance}" aria-label="回放里程">
 <div class="replayRow"><span id="routeDistance">0.0 / ${r.total.toFixed(1)} m</span><span>模拟 · 1× 为 1 m/s</span></div>
 <div class="replayRow replayBtns"><button id="routePlay">▶ 播放</button><button id="routeReset">回起点</button>
 <select id="routeRate" aria-label="回放倍速">${[.5,1,2,4,8,16,32,64].map(v=>`<option value="${v}" ${r.rate===v?'selected':''}>${v}×</option>`).join('')}</select></div>
 ${route.data.planned?'<div class="replayRow replayBtns"><button id="soloLodged" aria-pressed="false">只看倒伏段</button><button id="playLodged">从倒伏段播放</button></div>':''}</div>`
}
function pauseRoute(r){
 r.playing=false
 cancelAnimationFrame(r.frame)
 r.frame=0
}
function stopRouteReplay(){
 const r=entryPlan?.route?.replay
 if(r)pauseRoute(r)
 $('#routeSprite')?.remove()
}
function updateRouteVehicle(){
 const r=entryPlan?.route?.replay
 if(!r||!$('#routePlayer')||!r.legs.length)return
 const gate=$('#routeGate')
 if(gate)gate.style.display=r.visible?'none':''
 if(!r.visible)return
 let sprite=$('#routeSprite')
 if(!sprite){
  sprite=document.createElement('div');sprite.id='routeSprite'
  sprite.innerHTML=`<svg id="routeVehicle" viewBox="0 0 48 68" aria-label="久保田收割机，割台朝前">
<g stroke="#17282c" stroke-linejoin="round" stroke-width="1.4">
<rect x="5" y="20" width="38" height="42" rx="5" fill="#152329"/>
<path d="M9 22v38M39 22v38" stroke="#839297" stroke-width="6" stroke-dasharray="2 3"/>
<rect x="10" y="14" width="28" height="44" rx="4" fill="#f24f25"/>
<rect x="12" y="19" width="12" height="29" rx="2" fill="#fff4db"/>
<rect x="24" y="16" width="15" height="21" rx="3" fill="#eef2e2"/>
<path d="M25 18h12v10H25z" fill="#316377"/><path d="m27 25 6-6" stroke="#95d6de"/>
<path d="M16 24v18m4-18v18" stroke="#baa994"/>
<path d="M28 41h6m-6 3h6m-6 3h6" stroke="#61251d"/>
<path d="M14 20V10H35V19" fill="#bf4119"/>
<g id="routeCutter"><path d="M2 16V6l4-5 3 8 5-8 4 8 6-8 6 8 4-8 5 8 3-8 4 5v10z" fill="#ff6933"/><path d="M3 11h42" stroke="#ffe7ad" stroke-width="3"/></g>
</g><text x="24" y="55" fill="white" font-size="6" font-weight="bold" text-anchor="middle">Kubota</text></svg>`
  map.insertBefore(sprite,$('#caption'))
 }
 let lo=0,hi=r.legs.length
 while(hi-lo>1){
  const mid=(lo+hi)>>1
  if(r.legs[mid].start<=r.distance)lo=mid
  else hi=mid
 }
 const {a,b,start,len,reverse,kind,mode,phase,patchId}=r.legs[lo]
 const t=Math.min(1,Math.max(0,(r.distance-start)/len))
 const box=scene.getBoundingClientRect(),m=map.getBoundingClientRect()
 const sx=box.width/mosaic.size[0],sy=box.height/mosaic.size[1]
 const dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy
 const u=box.left-m.left+a[0]*sx+t*dx,v=box.top-m.top+a[1]*sy+t*dy
 const angle=Math.atan2(dx,-dy)+(reverse?Math.PI:0)
 sprite.style.transform='translate('+u+'px,'+v+'px)'
 sprite.classList.toggle('backing',reverse)
 $('#routeVehicle').style.transform='rotate('+angle+'rad)'
 const ended=r.distance>=r.total
 $('#routePhase').textContent=ended?'已到终点':(phase==='lodged'?'倒伏 '+patchId+' · '+(reverse?'倒车':({with:'顺收',side:'侧收',against:'逆收',unknown:'方向待核'}[mode]||'转移')):reverse?'倒车':harvestKinds[kind][0])+(r.playing?'':' · 暂停')
 $('#routePhase').classList.toggle('backing',reverse&&!ended)
 $('#routeSeek').value=r.distance
 $('#routeDistance').textContent=r.distance.toFixed(1)+' / '+r.total.toFixed(1)+' m'
 $('#routePlay').textContent=r.playing?'Ⅱ 暂停':ended?'↻ 重播':r.distance?'▶ 继续':'▶ 播放'
}
function playRoute(r){
 if(r.distance>=r.total)r.distance=entryPlan.route.solo?r.legs.find(l=>l.phase==='lodged').start:0
 r.visible=r.playing=true
 let last=performance.now()
 function tick(now){
  if(!r.playing||entryPlan?.route?.replay!==r)return
  r.distance=Math.min(r.total,r.distance+Math.max(0,Math.min(now-last,150))*r.rate/1000)
  last=now
  if(r.distance>=r.total)pauseRoute(r)
  else r.frame=requestAnimationFrame(tick)
  updateRouteVehicle()
 }
 tick(last)
}
panel.addEventListener('click',e=>{
 const r=entryPlan?.route?.replay
 if(!r)return
 if(e.target.id==='soloLodged'){
  const route=entryPlan.route
  route.solo=!route.solo
  e.target.setAttribute('aria-pressed',String(route.solo))
  e.target.textContent=route.solo?'显示全程':'只看倒伏段'
  if(route.solo){
   const start=r.legs.find(l=>l.phase==='lodged').start
   if(r.distance<start){pauseRoute(r);r.distance=start;r.visible=true}
   route.hidden.delete('lodged')
   $('[data-track=lodged]').checked=true
  }
  parcels.renderMap();updateRouteVehicle()
 }
 if(e.target.id==='playLodged'){
  const first=r.legs.find(l=>l.kind==='lodged')
  if(!first)return
  pauseRoute(r)
  entryPlan.route.hidden.delete('lodged')
  $('[data-track=lodged]').checked=true
  parcels.renderMap()
  r.distance=first.start;r.visible=true
  return playRoute(r)
 }
 if(e.target.id==='routePlay'){
  if(!r.playing)return playRoute(r)
  pauseRoute(r);updateRouteVehicle()
 }
 if(e.target.id==='routeReset'){
  if(entryPlan.route.solo)$('#soloLodged').click()
  pauseRoute(r);r.distance=0;r.visible=true;updateRouteVehicle()
 }
})
panel.addEventListener('input',e=>{
 const r=entryPlan?.route?.replay
 if(!r)return
 if(e.target.id==='routeRate')r.rate=Number(e.target.value)
 if(e.target.id==='routeSeek'){
  pauseRoute(r);r.visible=true
  const value=e.target.valueAsNumber
  if(entryPlan.route.solo&&value<r.legs.find(l=>l.phase==='lodged').start)$('#soloLodged').click()
  r.distance=r.total-value<.0001?r.total:value
  updateRouteVehicle()
 }
})
document.addEventListener('visibilitychange',()=>{
 const r=entryPlan?.route?.replay
 if(document.hidden&&r?.playing){pauseRoute(r);updateRouteVehicle()}
})
