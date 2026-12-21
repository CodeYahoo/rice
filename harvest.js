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
function* harvestSteps({field,avoid,gate,cut,width,laps}){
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
 function fill(rings,value){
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
   for(let i=1;i<row.length;i+=2)crop.fill(value,y*W+Math.ceil(row[i-1]-.5),y*W+Math.ceil(row[i]-.5))
  }
 }
 fill([field.map(grid)],1)
 for(const rings of avoid)fill(rings.map(r=>r.map(grid)),0)
 yield [14,W+' × '+H+' 网格，避让 '+avoid.length+' 块倒伏区',{avoid:avoid.length}]
 // Euclidean distance transform: vertical passes then lower envelope of parabolas.
 for(let x=0;x<W;x++){
  let d=0
  for(let k=x;k<N;k+=W)clear[k]=d=crop[k]?d+1:0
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
 const queue=new Int32Array(N),parent=new Int32Array(N),reachable=new Uint8Array(N)
 function flood(from,to){
  let head=0,tail=1
  queue[0]=from;parent.fill(-1);parent[from]=from
  while(head<tail){
   const u=queue[head++]
   if(u===to)return
   if(to<0)reachable[u]=1
   for(const j of [u+1,u-1,u+W,u-W]){
    if(clear[j]>=margin&&parent[j]===-1){parent[j]=u;queue[tail++]=j}
   }
  }
  return tail
 }
 const accessible=flood(seed,-1)
 yield [42,'入口连通范围约 '+(accessible*step*step).toFixed(1)+' m²']
 const safe=(a,b)=>line(a,b,p=>reachable[index(p)])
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
 function add(kind,points,level=0){
  for(const b of points.slice(1)){
   const a=current,len=dist(a,b)
   if(len<1e-6)continue
   if(!safe(a,b))throw Error('路径净距不足，请更换入田口或检查田块边界。')
   legs.push({kind,level,a,b,len,heading:Math.atan2(b[1]-a[1],b[0]-a[0])})
   current=b
  }
 }
 function link(end){
  if(safe(current,end))return add('move',[current,end])
  const from=index(current),to=index(end)
  flood(from,to)
  const route=[end]
  for(let i=to;i!==from;i=parent[i])route.push(center(i))
  route.push(center(from),current);route.reverse()
  const simple=[current]
  for(let i=0;i<route.length-1;){
   let j=i+1
   while(j+1<route.length&&safe(route[i],route[j+1]))j++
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
  if(!loops.length)break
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
 if(!completed)throw Error('没有足够的开边空间，请复核边界或倒伏阈值。')
 if(completed<laps)yield [55,'计划 '+laps+' 圈，实际可开边 '+completed+' 圈',{completed}]
 yield [69,'已提取 '+inner+' 层向心回转线',{inner}]
 // Alternate along the longest edge in the remaining uncut strips.
 const pending=new Uint8Array(N)
 let count=0
 for(let i=0;i<N;i++)if(!covered[i]&&reachable[i]){pending[i]=1;count++}
 let passes=0
 const extra=[]
 for(const shape of vectorize(pending,W,H,count)){
  const [left,top,right,bottom]=shape.box
  if(shape.pixels<50)continue
  const vertical=bottom-top>right-left
  const [a,b,l,r]=vertical?[left,right,top,bottom]:[top,bottom,left,right]
  const rows=Math.ceil((b-a)/spacing),point=(i,j)=>vertical?[j+.5,i+.5]:[i+.5,j+.5]
  let reverse=current[vertical?1:0]>(l+r)/2
  const group=[]
  for(let n=0;n<rows;n++){
   const j=Math.floor(a+(n+.5)*(b-a)/rows)
   const spans=[]
   for(let i=l;i<r;){
    if(!(pending[index(point(i,j))]&1)){i++;continue}
    const begin=i++
    while(i<r&&(pending[index(point(i,j))]&1))i++
    if(i-begin>=8)spans.push([point(begin,j),point(i-1,j)])
   }
   if(reverse)spans.reverse()
   for(const span of spans){
    if(reverse)span.reverse()
    group.push({kind:'finish',points:span});passes++
   }
   reverse=!reverse
  }
  if(group.length)extra.push(group)
 }
 yield [80,'沿狭窄余区安排 '+passes+' 趟补割',{passes}]
 // Visit isolated rings and small finishing strips as local excursions.
 // Returning at the same point preserves the uncut remainder of the main lap.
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
 current=center(seed)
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
 // Recompute the swept area from the driven path. Never credit reverse travel.
 covered.fill(0)
 const turns={head:0,normal:0,reverse:0,constrained:0,unresolved:0}
 let tip=legs[0].a
 function emit(leg,points,reverse=false,turn=null){
  const direction=reverse?'reverse':'forward'
  const {kind,level}=leg
  let seg=segments.at(-1)
  for(const b of points){
   const meters=dist(tip,b)*step
   if(meters<1e-8)continue
   if(!safe(tip,b))throw Error('转弯段净距不足，请复核田块与入田口。')
   if(!seg||seg.direction!==direction||seg.level!==level||seg.kind!==kind||seg.turn!==turn){
    seg={kind,level,turn,direction,meters:0,utm:[world(tip)]}
    segments.push(seg)
    if(reverse)turns.reverse++
   }
   seg.meters+=meters
   seg.utm.push(world(b))
   if(reverse||kind==='move')travel+=meters
   else{length+=meters;line(tip,b,mark)}
   tip=b
  }
 }
 for(let i=0;i<legs.length;i++){
  const leg=legs[i],next=legs[i+1]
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
 yield [94,'作业 '+length.toFixed(1)+' m，转移 '+travel.toFixed(1)+' m',{length,travel}]
 let total=0,done=0
 for(let k=0;k<N;k++)if(crop[k]){total++;done+=covered[k]}
 return {segments,turns,completed,inner,passes,length,travel,avoid:avoid.length,step,
  area:total*step**2,missed:(total-done)*step**2,percent:100*done/total}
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
