// Local metric coverage preview. All grid coordinates refer to cell corners.
importScripts('contours.js')
onmessage=async({data})=>{
 try{
  const steps=harvestSteps(data)
  let computeMs=0
  for(;;){
   const t=performance.now(),result=steps.next()
   computeMs+=performance.now()-t
   if(result.done){postMessage({...result.value,computeMs});break}
   postMessage({progress:result.value})
   // In presentation mode keep the worker at this checkpoint until the UI advances.
   if(data.paced)await new Promise(resolve=>{onmessage=resolve})
  }
 }catch(e){postMessage({error:e.message})}
}
function planHarvest(input){
 const steps=harvestSteps(input)
 let r
 do{r=steps.next()}while(!r.done)
 return r.value
}
function* harvestSteps({field,avoid,gate,cut,width,laps,lodging=[],directionWeight=.5}){
 const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
 const origin=field[0]
 let longest=0,c=1,s=0
 field.forEach((a,i)=>{
  const b=field[(i+1)%field.length],len=dist(a,b)
  if(len>longest){longest=len;c=(b[0]-a[0])/len;s=(b[1]-a[1])/len}
 })
 const rotate=([x,y])=>[(x-origin[0])*c+(y-origin[1])*s,(y-origin[1])*c-(x-origin[0])*s]
 const bounds=field.map(rotate),xs=bounds.map(p=>p[0]),ys=bounds.map(p=>p[1])
 const step=cut/16,x0=Math.min(...xs)-step*3,y0=Math.min(...ys)-step*3
 const W=Math.ceil((Math.max(...xs)-x0)/step)+3,H=Math.ceil((Math.max(...ys)-y0)/step)+3,N=W*H
 if(!(N>0&&N<=6000000))throw Error('田块过大或尺度异常，请分区规划。')
 const grid=p=>{const [x,y]=rotate(p);return [(x-x0)/step,(y-y0)/step]}
 const world=([i,j])=>[origin[0]+(x0+i*step)*c-(y0+j*step)*s,origin[1]+(x0+i*step)*s+(y0+j*step)*c]
 const index=([x,y])=>Math.floor(y)*W+Math.floor(x)
 const center=k=>[k%W+.5,(k/W|0)+.5]
 const crop=new Uint8Array(N),clear=new Float32Array(N)
 // Even-odd rasterization preserves holes. Mark every obstacle boundary cell,
 // including thin slivers which can fall between adjacent sample rows.
 function fill(rings,value,label=0){
  const rows=new Map()
  for(const r of rings)for(let i=0,j=r.length-1;i<r.length;j=i++){
   const a=r[j],b=r[i],dx=b[0]-a[0],dy=b[1]-a[1]
   if(!value){
    const n=Math.ceil(Math.hypot(dx,dy)*3)||1
    for(let z=0;z<=n;z++)crop[index([a[0]+dx*z/n,a[1]+dy*z/n])]=0
   }
   for(let y=Math.ceil(Math.min(a[1],b[1])-.5);y+.5<Math.max(a[1],b[1]);y++){
    if(!rows.has(y))rows.set(y,[])
    rows.get(y).push(a[0]+(y+.5-a[1])*dx/dy)
   }
  }
  for(const [y,row] of rows){
   row.sort((a,b)=>a-b)
   for(let i=1;i<row.length;i+=2){
    const a=y*W+Math.ceil(row[i-1]-.5),b=y*W+Math.ceil(row[i]-.5)
    crop.fill(value,a,b)
    if(label)labels.fill(label,a,b)
   }
  }
 }
 fill([field.map(grid)],1)
 const fieldMask=crop.slice(),labels=new Uint32Array(N)
 avoid.forEach((rings,i)=>fill(rings.map(r=>r.map(grid)),0,i+1))
 yield [14,W+' × '+H+' 网格，避让 '+avoid.length+' 块倒伏区',{avoid:avoid.length}]
 // Euclidean distance transform: vertical passes then lower envelope of parabolas.
 function clearance(mask){
  for(let x=0;x<W;x++){
   let d=0
   for(let k=x;k<N;k+=W)clear[k]=d=mask[k]?d+1:0
   d=0
   for(let k=N-W+x;k>=0;k-=W){d=Math.min(clear[k],d+1);clear[k]=d*d}
  }
  const v=new Int32Array(W),z=new Float64Array(W+1),f=new Float32Array(W)
  let max=0
  for(let y=0;y<N;y+=W){
   f.set(clear.subarray(y,y+W))
   let k=0
   v[0]=0;z[0]=-Infinity;z[1]=Infinity
   for(let q=1;q<W;q++){
    let t
    while(true){
     const p=v[k]
     t=(f[q]+q*q-f[p]-p*p)/(2*(q-p))
     if(t>z[k])break
     k--
    }
    v[++k]=q;z[k]=t;z[k+1]=Infinity
   }
   k=0
   for(let q=0;q<W;q++){
    while(z[k+1]<q)k++
    clear[y+q]=Math.sqrt((q-v[k])**2+f[v[k]])
    max=Math.max(max,clear[y+q])
   }
  }
  return max
 }
 clearance(crop)
 yield [29,'网格间距 '+(step*100).toFixed(2)+' cm，机宽 '+width.toFixed(2)+' m']
 const spacing=15,margin=width/(2*step)+1,first=margin+1.5
 const start=grid(gate)
 let seed=-1,best=Infinity
 for(let i=0;i<N;i++)if(clear[i]>=first){
  const d=dist(start,center(i))
  if(d<best){seed=i;best=d}
 }
 if(seed<0||best*step>3)throw Error('入田口附近空间不足或有大斑块，请更换入田口。')
 const at=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]
 function line(a,b,visit){
  const n=Math.ceil(dist(a,b)*3)||1
  for(let i=0;i<=n;i++)if(!visit(at(a,b,i/n)))return false
  return true
 }
 if(!line(start,center(seed),p=>dist(p,start)<1||crop[index(p)]))throw Error('进田方向被阻挡，请重新选择入田口。')
 const queue=new Int32Array(N),parent=new Int32Array(N)
 let reachable=new Uint8Array(N)
 function flood(from,to,avoidUncut=false){
  let head=0,tail=1
  queue[0]=from;parent.fill(-1);parent[from]=from
  while(head<tail){
   const u=queue[head++]
   if(u===to)return
   if(to<0)reachable[u]=1
   for(const j of [u+1,u-1,u+W,u-W]){
    if((to<0?clear[j]>=margin:reachable[j])&&parent[j]===-1&&(!avoidUncut||!labels[j]||covered[j])){parent[j]=u;queue[tail++]=j}
   }
  }
  return tail
 }
 // Compute field-only access separately. Never join through a narrow neck
 // in the field boundary, even when opening a pass through lodged crop.
 clearance(fieldMask)
 flood(seed,-1)
 const fullReach=reachable
 const max=clearance(crop)
 const zones=new Int32Array(N)
 let zoneCount=0,blocked=0
 reachable=new Uint8Array(N)
 function labelZone(from){
  const id=++zoneCount
  let tail=1
  queue[0]=from;zones[from]=id
  for(let i=0;i<tail;i++){
   const u=queue[i]
   reachable[u]=1
   for(const j of [u+1,u-1,u+W,u-W])if(!zones[j]&&fullReach[j]&&clear[j]>=margin){
    zones[j]=id;queue[tail++]=j
   }
  }
  return tail
 }
 const accessible=labelZone(seed)
 for(let k=0;k<N;k++)if(!zones[k]&&clear[k]>=margin){
  if(fullReach[k])labelZone(k)
  else blocked++
 }
 const normalReach=reachable
 yield [42,'入口连通范围约 '+(accessible*step*step).toFixed(1)+' m²，识别 '+zoneCount+' 个正常稻可通行分区']
 const safe=(a,b)=>line(a,b,p=>reachable[index(p)]&&(reachable!==normalReach||zones[index(p)]===zones[index(a)]))
 const covered=new Uint8Array(N),segments=[],tracks=[],legs=[]
 let current=center(seed),length=0,travel=0
 function mark([x,y]){
  for(let j=Math.ceil(y-8.5);j<=y+7.5;j++){
   const half=Math.sqrt(64-(j+.5-y)**2)
   covered.fill(1,j*W+Math.ceil(x-half-.5),j*W+Math.floor(x+half-.5)+1)
  }
  return true
 }
 // Keep the original coverage order. Round junctions only after all transfers
 // have been inserted, including junctions between separate path segments.
 let patch=null,mode=null
 function add(kind,points,level=0){
  for(const b of points.slice(1)){
   const a=current,len=dist(a,b)
   if(len<1e-6)continue
   if(!safe(a,b))throw Error('路径净距不足，请更换入田口或检查田块边界。')
   legs.push({kind,level,patch,mode,transfer:reachable===network,a,b,len,heading:Math.atan2(b[1]-a[1],b[0]-a[0])})
   current=b
  }
 }
 function link(end){
  // Prefer already worked strips. If they are disconnected, route inside
  // field clearance and flag transfers that may cross standing lodged rice.
  const from=index(current),to=index(end)
  let strict=patch!=null&&(!labels[to]||covered[to])
  const free=(a,b)=>strict?line(a,b,p=>{
   const k=index(p)
   return reachable[k]&&(!labels[k]||covered[k])
  }):safe(a,b)
  if(free(current,end))return add('move',[current,end])
  if(strict){
   const prev=legs.at(-1)
   if(prev?.kind==='lodged'&&free(current,prev.a)&&free(prev.a,end)){
    add('move',[current,prev.a,end]);return
   }
   flood(from,to,true)
   if(parent[to]===-1)strict=false
  }
  if(!strict)flood(from,to)
  if(parent[to]===-1)throw Error('未找到田内连通路径，请分区规划。')
  const route=[end]
  for(let i=to;i!==from;i=parent[i])route.push(center(i))
  route.push(center(from),current);route.reverse()
  const simple=[current]
  for(let i=0;i<route.length-1;){
   let j=i+1
   while(j+1<route.length&&free(route[i],route[j+1]))j++
   simple.push(route[j]);i=j
  }
  add('move',simple)
 }
 // Simplify raster contours only when the chord retains clearance.
 function simplify(ps){
  const out=[ps[0]],stack=[[0,ps.length-1]]
  while(stack.length){
   const [i,j]=stack.pop(),a=ps[i],b=ps[j],dx=b[0]-a[0],dy=b[1]-a[1]
   let maxD=-1,split=i+1
   for(let k=i+1;k<j;k++){
    const p=ps[k],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)))
    const d=dist(p,at(a,b,t))
    if(d>maxD){maxD=d;split=k}
   }
   if(j>i+1&&(maxD>1.05||!safe(a,b)))stack.push([split,j],[i,split])
   else out.push(b)
  }
  return out
 }
 function shapesAt(level){
  const mask=new Uint8Array(N)
  let n=0
  for(let i=0;i<N;i++)if(reachable[i]&&clear[i]>=level){mask[i]=1;n++}
  return vectorize(mask,W,H,n)
 }
 let completed=0,inner=0
 for(let level=0;first+spacing*level<=max;level++){
  const threshold=first+spacing*level
  const loops=[]
  for(const shape of shapesAt(threshold)){
   const [x,y,u,w]=shape.box
   if(level>=laps&&Math.min(u-x,w-y)<spacing*3)continue
   for(const ring of shape.rings){
    const ps=[]
    for(let i=0;i<ring.length;i+=2)ps.push([ring[i],ring[i+1]])
    ps.push(ps[0])
    if(ps.every((p,i)=>!i||safe(ps[i-1],p))){
     const loop=simplify(ps)
     if(loop.reduce((d,p,i)=>i?d+dist(loop[i-1],p):0,0)>=8)loops.push(loop)
    }
   }
  }
  if(!loops.length)continue
  if(level<laps)completed++
  else inner++
  let lapStart
  while(loops.length){
   let d=Infinity,id,edge,p
   loops.forEach((ps,j)=>{
    for(let i=1;i<ps.length;i++){
     const a=ps[i-1],b=ps[i],dx=b[0]-a[0],dy=b[1]-a[1]
     const t=((current[0]-a[0])*dx+(current[1]-a[1])*dy)/(dx*dx+dy*dy||1)
     const q=at(a,b,Math.max(0,Math.min(1,t)))
     if(dist(current,q)<d){d=dist(current,q);id=j;edge=i;p=q}
    }
   })
   const ps=loops.splice(id,1)[0]
   const points=[p,...ps.slice(edge),...ps.slice(1,edge),p].filter((a,i,arr)=>!i||dist(a,arr[i-1])>1e-6)
   if(points.length<2)continue
   const kind=level<laps?'head':'inward'
   tracks.push({kind,points,level:level+1})
   lapStart??=p
   for(let j=1;j<points.length;j++)line(points[j-1],points[j],mark)
   current=p
  }
  if(lapStart)current=lapStart
  if(level+1===laps)yield [55,'已提取 '+completed+' 圈开边线',{completed}]
 }

 if(completed<laps)yield [55,'计划 '+laps+' 圈，实际可开边 '+completed+' 圈',{completed}]
 yield [69,'已提取 '+inner+' 层向心回转线',{inner}]
 // Alternate along the longest edge in the remaining uncut strips.
 let passes=0,rechecks=0
 const extra=[]
 function finishStrips(recheck){
  const pending=new Uint8Array(N)
  let count=0
  for(let i=0;i<N;i++)if(!covered[i]&&reachable[i]){pending[i]=1;count++}
  for(const shape of vectorize(pending,W,H,count)){
   const [left,top,right,bottom]=shape.box
   if(shape.pixels<(recheck?100:50))continue
   // A second sweep across the first scan direction catches irregular ends.
   const vertical=(bottom-top>right-left)!==recheck
   const [a,b,l,r]=vertical?[left,right,top,bottom]:[top,bottom,left,right]
   const rows=Math.ceil((b-a)/spacing),point=(i,j)=>vertical?[j+.5,i+.5]:[i+.5,j+.5]
   let reverse=current[vertical?1:0]>(l+r)/2
   const groups=new Map()
   for(let n=0;n<rows;n++){
    const j=Math.floor(a+(n+.5)*(b-a)/rows)
    const spans=[]
    for(let i=l;i<r;){
     const needed=i=>(pending[index(point(i,j))]&1)&&!covered[index(point(i,j))]
     if(!needed(i)){i++;continue}
     const begin=i++
     while(i<r&&needed(i))i++
     if(i-begin>=8)spans.push([point(begin,j),point(i-1,j)])
    }
    if(reverse)spans.reverse()
    for(const span of spans){
     if(reverse)span.reverse()
     const id=zones[index(span[0])]
     if(!groups.has(id))groups.set(id,[])
     groups.get(id).push({kind:'finish',points:span});passes++
     if(recheck)rechecks++
     line(...span,mark)
    }
    reverse=!reverse
   }
   extra.push(...groups.values())
  }
 }
 finishStrips(false)
 finishStrips(true)
 yield [80,'安排 '+passes+' 趟补割，其中覆盖复查新增 '+rechecks+' 趟',{passes}]
 // Visit isolated rings and small finishing strips as local excursions.
 // Returning at the same point preserves the uncut remainder of the main lap.
 const batches=new Map([[1,{tracks:[],extra:[]}]])
 function batch(track){
  const id=zones[index(track.points[0])]
  if(!batches.has(id))batches.set(id,{tracks:[],extra:[]})
  return batches.get(id)
 }
 for(const track of tracks)batch(track).tracks.push(track)
 for(const group of extra)batch(group[0]).extra.push(group)
 function workZone({tracks,extra}){
  const main=[],groups=[]
  for(const track of tracks){
   if(main.at(-1)?.level===track.level)groups.push([track])
   else main.push({...track,visits:[]})
  }
  const tail=[]
  for(const group of [...groups,...extra]){
   const firstTrack=group[0],loop=!!firstTrack.level
   const a=firstTrack.points[0],b=group.at(-1).points.at(-1)
   if(!loop&&group.some(t=>dist(...t.points)*step>15)){tail.push(group);continue}
   let best=Infinity,visit
   for(const track of main){
    if(loop?track.level!==firstTrack.level:inner&&track.kind==='head')continue
    for(let i=1;i<track.points.length;i++){
     const u=track.points[i-1],v=track.points[i],dx=v[0]-u[0],dy=v[1]-u[1]
     const t=Math.max(0,Math.min(1,(((a[0]+b[0])/2-u[0])*dx+((a[1]+b[1])/2-u[1])*dy)/(dx*dx+dy*dy)))
     const p=at(u,v,t),d=dist(a,p)+dist(b,p)
     if(d>=best)continue
     const cost=d+(safe(p,a)&&safe(p,b)?0:spacing*4)
     if(cost<best){best=cost;visit={track,i,t,p,group}}
    }
   }
   if(visit)visit.track.visits.push(visit)
   else tail.push(group)
  }
  function work(group){
   for(const {kind,points,level} of group){link(points[0]);add(kind,points,level)}
  }
  for(const {kind,points,level,visits} of main){
   link(points[0])
   let i=1
   for(const v of visits.sort((a,b)=>a.i-b.i||a.t-b.t)){
    add(kind,[current,...points.slice(i,v.i),v.p],level)
    work(v.group);link(v.p);i=v.i
   }
   add(kind,[current,...points.slice(i)],level)
  }
  while(tail.length){
   tail.sort((a,b)=>dist(current,a[0].points[0])-dist(current,b[0].points[0]))
   work(tail.shift())
  }
 }
 // Reuse worked zones and the centre lines of previously opened passes.
 // Multi-source BFS minimises new grid steps through avoided crop.
 current=center(seed)
 let bridges=0
 const regionCount=batches.size
 const network=new Uint8Array(N)
 function connectZone(id){
  let head=0,tail=0
  parent.fill(-1)
  for(let k=0;k<N;k++)if(zones[k]===id||network[k]){
   network[k]=1;parent[k]=k;queue[tail++]=k
  }
  while(head<tail){
   const u=queue[head++]
   if(batches.has(zones[u])){
    const path=[center(u)]
    for(let k=u;parent[k]!==k;k=parent[k])path.push(center(parent[k]))
    path.reverse()
    reachable=network
    link(path[0])
    reachable=fullReach
    const route=simplify(path)
    add('bridge',route)
    // Mark a thin connected centre corridor inside the swept swath.
    for(let i=1;i<route.length;i++)line(route[i-1],route[i],p=>{
     const k=index(p)
     for(const j of [k,k-1,k+1,k-W,k+W])if(fullReach[j])network[j]=1
     return mark(p)
    })
    reachable=normalReach
    bridges++
    return zones[u]
   }
   for(const v of [u+1,u-1,u+W,u-W])if(fullReach[v]&&parent[v]===-1){
    parent[v]=u;queue[tail++]=v
   }
  }
  throw Error('分区间没有满足田埂净距的通道，请分区规划。')
 }
 let id=1
 while(batches.size){
  workZone(batches.get(id))
  batches.delete(id)
  if(batches.size)id=connectZone(id)
 }
 if(!legs.length)throw Error('没有足够的作业空间，请复核边界或倒伏阈值。')
 const jobs=avoid.map((_,i)=>({id:lodging[i]?.id??i+1,angles:lodging[i]?.angles||[],cells:[]}))

 let undirected=0
 const usage={with:0,side:0,against:0,unknown:0}
 reachable=fullReach
 for(let k=0;k<N;k++)if(fieldMask[k]&&labels[k])jobs[labels[k]-1].cells.push(k)
 const weight=Math.max(0,Math.min(1,directionWeight))
 const order=[]
 // A concentration-weighted direction and a principal shape axis give
 // alternative sweep headings. Compare the turn count and directional loss.
 function prepare(job){
  let xx=0,yy=0,xy=0,x=0,y=0,dx=0,dy=0,confidence=0
  const n=job.cells.length
  if(!n)return
  for(const k of job.cells){
   const [u,v]=center(k)
   x+=u;y+=v;xx+=u*u;xy+=u*v;yy+=v*v
  }
  job.center=[x/n,y/n]
  for(const [angle,score] of job.angles){
   dx+=Math.cos(angle)*score;dy+=Math.sin(angle)*score;confidence+=score
  }
  const known=confidence>0&&Math.hypot(dx,dy)>.15*confidence
  job.vectors=job.angles.filter(a=>a[2]).map(([angle,score,pos])=>{
   const theta=angle-Math.atan2(s,c)
   return {p:grid(pos),u:Math.cos(theta),v:Math.sin(theta),score}
  })
  const along=Math.atan2(dy,dx)-Math.atan2(s,c)
  const axis=.5*Math.atan2(2*(xy-x*y/n),xx-yy-(x*x-y*y)/n)
  const options=known?[along,along+Math.PI/2,axis]:[axis]
  let best=Infinity
  for(const angle of options){
   let ux=Math.cos(angle),uy=Math.sin(angle)
   if(known&&Math.cos(angle-along)<0){ux=-ux;uy=-uy}
   const alignment=known?Math.abs(Math.cos(angle-along)):0
   let lo=Infinity,hi=-Infinity
   for(const k of job.cells){
    const [a,b]=center(k),t=b*ux-a*uy
    lo=Math.min(lo,t);hi=Math.max(hi,t)
   }
   const rows=Math.max(1,Math.ceil((hi-lo+1)/spacing-1e-8))
   const score=(1-weight)*rows+weight*(1-alignment)*Math.max(2,Math.sqrt(n)/spacing)*2
   if(score<best){
    best=score
    Object.assign(job,{known,ux,uy,lo,hi,rows,alignment})
   }
  }
 }
 for(const job of jobs)prepare(job)
 const waiting=jobs.filter(j=>j.center)
 while(waiting.length){
  let nearest=0
  for(let i=1;i<waiting.length;i++)if(dist(current,waiting[i].center)<dist(current,waiting[nearest].center))nearest=i
  const job=waiting.splice(nearest,1)[0]
  const {ux,uy,lo,hi,rows,known,alignment}=job
  const bands=Array.from({length:rows},()=>[])
  const pitch=(hi-lo+1)/rows
  for(const k of job.cells){
   const [x,y]=center(k)
   bands[Math.min(rows-1,Math.floor((y*ux-x*uy-lo+.5)/pitch))].push(x*ux+y*uy)
  }
  const spans=[]
  for(let j=0;j<rows;j++){
   const band=bands[j].sort((a,b)=>a-b)
   const v=lo-.5+pitch*(j+.5)
   const point=t=>[ux*t-uy*v,uy*t+ux*v]
   // Split concavities, then clip each swath to reachable machine centres.
   for(let i=0;i<band.length;){
    const start=band[i++]
    while(i<band.length&&band[i]-band[i-1]<=8)i++
    const end=band[i-1]
    let a,b
    function flush(){
     if(a&&dist(a,b)>=2)spans.push([a,b])
     a=b=null
    }
    for(let t=start-10;t<=end+10;t+=.5){
     const p=point(t)
     if(p[0]<0||p[0]>=W||p[1]<0||p[1]>=H||!reachable[index(p)]){flush();continue}
     if(a&&!safe(b,p))flush()
     a??=p;b=p
    }
    flush()
   }
  }
  if(spans.length&&dist(current,spans.at(-1)[0])<dist(current,spans[0][0]))spans.reverse()
  patch=job.id
  let started=false,missing=false
  for(let [a,b] of spans){
   if(!safe(a,b))continue
   // Local votes let adjacent passes follow opposing reviewed arrows.
   let vx=0,vy=0,mass=0
   for(const {p,u,v,score} of job.vectors){
    const along=(p[0]-a[0])*ux+(p[1]-a[1])*uy
    const across=(p[1]-a[1])*ux-(p[0]-a[0])*uy
    if(along< -spacing||along>dist(a,b)+spacing||Math.abs(across)>spacing)continue
    const w=score/(1+(across/8)**2)
    vx+=w*u;vy+=w*v;mass+=w
   }
   const norm=Math.hypot(vx,vy)
   const dot=norm>.15*mass?(vx*ux+vy*uy)/norm:known?alignment:null
   if(dot<0)[a,b]=[b,a]
   const side=dot!=null&&Math.abs(dot)<.5
   const reverseCost=dot==null||side?0:weight*2*(dist(a,b)+spacing)
   const reverse=(reverseCost===0?1:1-weight)*(dist(current,a)-dist(current,b))>reverseCost
   if(reverse)[a,b]=[b,a]
   mode=null
   link(a)
   mode=dot==null?'unknown':side?'side':reverse?'against':'with'
   if(dot==null)missing=true
   add('lodged',[a,b])
   line(a,b,mark)
   if(!started){order.push(patch);started=true}
  }
  job.known=started&&!missing
  if(missing)undirected++
 }
 yield [90,'倒伏斑块 '+order.length+' / '+jobs.length+' 块已布线，'+undirected+' 块方向不足',{planned:order.length}]


 // Recompute the swept area from the driven path. Never credit reverse travel.
 covered.fill(0)
 const turns={head:0,normal:0,reverse:0,constrained:0,unresolved:0}
 let tip=legs[0].a,crossing=0
 function emit(leg,points,reverse=false,turn=null){
  const direction=reverse?'reverse':'forward'
  const {level,patch}=leg
  const kind=patch!=null&&turn?'move':leg.kind
  const phase=leg.transfer||leg.kind==='bridge'?'bridge':patch==null?'normal':'lodged'
  const mode=kind==='lodged'?leg.mode:null
  let seg=segments.at(-1)
  for(const b of points){
   const meters=dist(tip,b)*step
   if(meters<1e-8)continue
   if(!safe(tip,b))throw Error('转弯段净距不足，请复核田块与入田口。')
   if(!seg||seg.patchId!==patch||seg.mode!==mode||seg.direction!==direction||seg.level!==level||seg.kind!==kind||seg.turn!==turn){
    seg={kind,phase,patchId:patch,mode,level,turn,direction,meters:0,utm:[world(tip)]}
    segments.push(seg)
    if(reverse)turns.reverse++
   }
   seg.meters+=meters
   seg.utm.push(world(b))
   if(reverse||kind==='move'){
    travel+=meters
    if(phase==='lodged'&&!line(tip,b,p=>!labels[index(p)]||covered[index(p)])){
     if(!seg.crossesUncut){seg.crossesUncut=true;crossing++}
    }
   }
   else{length+=meters;if(mode)usage[mode]+=meters;line(tip,b,mark)}
   tip=b
  }
 }
 for(let i=0;i<legs.length;i++){
  const leg=legs[i],next=legs[i+1]
  reachable=leg.transfer?network:leg.kind==='bridge'||leg.patch!=null?fullReach:normalReach
  if(!next){emit(leg,[leg.b]);break}
  const angle=Math.atan2(Math.sin(next.heading-leg.heading),Math.cos(next.heading-leg.heading))
  const degrees=Math.abs(angle)*180/Math.PI
  const head=leg.kind==='head'||next.kind==='head'
  const sharp=degrees>=65
  if(degrees<7){
   emit(leg,[leg.b])
   continue
  }
  let bend=fitTurn(leg,next,angle,step,head,sharp,safe)
  if(!bend&&degrees>179.999) bend=fitTurn(leg,next,-angle,step,head,sharp,safe)
  if(!bend){
   if(sharp)turns.unresolved++
   emit(leg,[leg.b]);continue
  }
  emit(leg,[bend.start])
  const turn=sharp&&!bend.fillet?(head?'head':'normal'):'arc'
  if(turn!=='arc')turns[turn]++
  if(bend.fillet)turns.unresolved++
  if(bend.tight)turns.constrained++
  for(const part of bend.parts)emit(leg,part.points,part.reverse,turn)
 }
 yield [96,'作业 '+length.toFixed(1)+' m，转移 '+travel.toFixed(1)+' m',{length,travel}]
 const summary=(total,done)=>({area:total*step**2,missed:(total-done)*step**2,percent:total?100*done/total:null})
 let normal=0,normalDone=0,lodged=0,lodgedDone=0
 for(let k=0;k<N;k++)if(fieldMask[k]){
  if(labels[k]){lodged++;lodgedDone+=covered[k]}
  else{normal++;normalDone+=covered[k]}
 }
 const lodgedLength=Object.values(usage).reduce((a,b)=>a+b,0)
 const patches=jobs.map(j=>({id:j.id,directed:!!j.known,...summary(j.cells.length,j.cells.reduce((v,k)=>v+covered[k],0))}))
 const bridgeLength=segments.reduce((s,t)=>s+(t.kind==='bridge'&&t.direction==='forward'?t.meters:0),0)
 return {regions:regionCount,bridges,bridgeLength,rechecks,blockedArea:blocked*step**2,segments,turns,completed,inner,passes,length,travel,avoid:avoid.length,step,planned:order.length,
  normal:summary(normal,normalDone),lodged:{...summary(lodged,lodgedDone),order,usage,undirected,patches,crossing},
  lodgedLength,...summary(normal+lodged,normalDone+lodgedDone)}
}

// Construct a tangent maneuver in an incoming-heading frame (metres).
// Segment endpoints are connected in driving order, including gear changes.
// Reference points 2–18: back straight, swing, back on an arc, then turn in.
// Points 138–154: forward arc and runout, back on an arc, forward to resume.
// The sampled ~2 m and ~4 m radii are preview geometry, not vehicle limits.
function fitTurn(leg,next,angle,step,head,sharp,safe){
 const theta=Math.abs(angle),side=Math.sign(angle),sn=Math.sin(theta),cs=Math.cos(theta)
 const ux=Math.cos(leg.heading),uy=Math.sin(leg.heading)
 const limitIn=.47*leg.len*step,limitOut=.47*next.len*step
 const [bx,by]=leg.b
 function attempt(recipe,compact,fillet=false,closed=false){
  let x=0,y=0,h=0
  const strokes=[]
  // Each pair specifies final heading as a fraction of the corner angle
  // and signed radius. A null heading denotes a straight signed distance.
  for(const [fraction,m] of recipe){
   const reverse=m<0
   let stroke=strokes.at(-1)
   if(!stroke||stroke.reverse!==reverse){
    stroke={reverse,points:[]}
    strokes.push(stroke)
   }
   if(fraction===null){
    x+=m*Math.cos(h);y+=m*Math.sin(h)
    stroke.points.push([x,y]);continue
   }
   const end=theta*fraction,d=end-h,r=m*Math.sign(d)
   const n=Math.max(3,Math.ceil(Math.abs(d)/.105),Math.ceil(Math.abs(d*r)/.22))
   for(let j=1;j<=n;j++){
    const t=h+d*j/n
    stroke.points.push([x+r*(Math.sin(t)-Math.sin(h)),y+r*(Math.cos(h)-Math.cos(t))])
   }
   ;[x,y]=stroke.points.at(-1)
   h=end
  }
  // Solve for tangent contacts on both original legs, mirrored for right turns.
  const exit=closed?0:y/sn,entry=closed?0:exit*cs-x
  if(closed)strokes.at(-1).points[strokes.at(-1).points.length-1]=[0,0]
  const initialBack=recipe[0][0]===null&&strokes[0].reverse
  if(exit< -1e-6||(!initialBack&&entry>1e-6))return
  // A straight first reverse may start directly at the vertex. Its length
  // follows from tangency, bounded by the already traversed approach.
  const back=initialBack?-entry-strokes[0].points[0][0]:0
  if(initialBack&&back<1)return
  let scale=Math.min(1,limitIn/Math.max(1e-9,-entry),limitOut/Math.max(1e-9,exit))
  if(initialBack)scale=Math.min(scale,limitIn/back)
  for(let trial=0;trial<12&&scale>.001;trial++,scale*=.72){
   if(sharp&&!fillet&&scale<(compact ? .42 : .6))return
   const project=([a,b])=>[bx+((entry+a)*ux-b*side*uy)*scale/step,by+((entry+a)*uy+b*side*ux)*scale/step]
   const start=initialBack?leg.b:project([0,0]),parts=[]
   let p=start,ok=true
   for(const stroke of strokes){
    const points=[]
    for(const q of stroke.points){
     const z=project(q)
     if(!safe(p,z)){ok=false;break}
     points.push(z);p=z
    }
    if(!ok)break
    parts.push({reverse:stroke.reverse,points})
   }
   if(ok&&safe(leg.a,start)&&safe(p,next.b))return {start,parts,fillet,tight:sharp&&!fillet&&(compact||scale<.999)}
  }
 }
 // At a reversal, the tangent lines coincide. A symmetric three- or
 // five-stroke turn changes heading while returning to the same vertex.
 function closedTurn(sign){
  const half=Math.asin(Math.sin(theta/2)/(head?4*Math.cos(theta/4):2))/theta
  const r=2*sign
  return attempt(head?
   [[.25-half,r],[.25+half,-r],[.75-half,r],[.75+half,-r],[1,r]]:
   [[.5-half,r],[.5+half,-r],[1,r]],true,false,true)
 }
 if(Math.PI-theta<.00002)return closedTurn(1)||closedTurn(-1)
 if(!sharp)return attempt([[1,2]],false)
 if(theta<2.36){
  const standard=head?
   [[null,-2.95],[.48,4],[.06,-2.85],[1,2]]:
   [[null,1],[.5,2],[null,1],[null,-3.1],[1,-2],[null,3]]
  const fit=attempt(standard,false)
  if(fit)return fit
 }
 // Confined corners: alternate steering and travel direction before the
 // junction. Allocate at most 47% of either leg to avoid touching adjacent bends.
 const compact=attempt(head?[[.26,2],[.32,-2],[.68,2],[.74,-2],[1,2]]:
                            [[.42,2],[.58,-2],[1,2]],true)
 if(compact)return compact
 // Short approaches: vary the reverse sweep instead of shrinking the
 // maneuver to a few centimetres. Resolve the net displacement on the
 // angle bisector, with one reverse arc or two symmetric reverse arcs.
 const trim=Math.min(limitIn,limitOut,.65)
 const factor=head?4*Math.cos(theta/4):2
 const half=Math.asin((Math.sin(theta/2)-trim*Math.cos(theta/2)/2)/factor)/theta
 const adjusted=attempt(head?
  [[.25-half,2],[.25+half,-2],[.75-half,2],[.75+half,-2],[1,2]]:
  [[.5-half,2],[.5+half,-2],[1,2]],true)
 return adjusted||closedTurn(-1)||closedTurn(1)||attempt([[1,2]],true,true)
}
