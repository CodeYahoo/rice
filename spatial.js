// DOM coordinates use the upper left pixel edge as (0,0), centres as (i+.5,j+.5).
const coordinateSystems=new WeakMap()
function coordinates(m){
 if(!m?.transform||m.relative)return null
 if(coordinateSystems.has(m))return coordinateSystems.get(m)
 let system=null
 try{
  const [x0,a,b,y0,d,e]=m.transform,det=a*e-b*d
  if(!det||!proj4.defs(m.crs))throw Error()
  const native=proj4(m.crs,'EPSG:4326')
  const world=([x,y])=>[x0+x*a+y*b,y0+x*d+y*e]
  const lonlat=p=>native.forward(world(p))
  const [lon,lat]=lonlat(m.size.map(n=>n/2))
  if(!(Math.abs(lon)<=180&&lat>=-80&&lat<=84))throw Error()
  const original=/^EPSG:32[67]\d\d$/.test(m.crs)
  const code=original?+m.crs.slice(5):(lat<0?32700:32600)+Math.min(60,Math.floor((lon+180)/6)+1)
  const grid=proj4(m.crs,'EPSG:'+code)
  const utm=p=>original?world(p):grid.forward(world(p))
  function pixel(p,from){
   const [x,y]=from==='ll'?native.inverse(p):original?p:grid.inverse(p)
   return [((x-x0)*e-(y-y0)*b)/det,((y-y0)*a-(x-x0)*d)/det]
  }
  system={utm,lonlat,pixel,code,zone:code%100+(code<32700?'N':'S')}
 }catch{}
 coordinateSystems.set(m,system)
 return system
}
let boundaries=true
function bindPatches(s,shapes){
 const find=patchIndex(shapes),geo=coordinates(s.source),directions=[]
 for(const patch of shapes)patch.samples=[]
 for(const tile of s.axes)for(let i=0;i<tile.length;i+=5){
  const x=tile[i],y=tile[i+1],angle=tile[i+2],score=tile[i+3]
  const patch=find(x,y)
  if(!patch)throw Error('方向点未能关联斑块')
  const sign=outwardSign(x,y,angle,...s.source.size)
  const dx=Math.cos(angle)*(sign||1),dy=Math.sin(angle)*(sign||1)
  const sample={patchId:patch.id,x,y,score,axisDeg:angle*180/Math.PI,directed:!!sign,reversed:false}
  if(geo){
   const [east,north]=geo.utm([x,y]),[u,v]=geo.utm([x+dx,y+dy])
   const bearing=(Math.atan2(u-east,v-north)*180/Math.PI+360)%360
   Object.assign(sample,{east,north,gridBearing:sign?bearing:null,gridAxis:bearing%180})
  }
  patch.samples.push(sample);directions.push(sample)
 }
 s.patches=shapes;s.patchAt=find;s.directions=directions
}
function drawPatches(ctx,s,left,top,sx,sy,limit,H){
 ctx.save()
 ctx.beginPath();ctx.rect(0,0,Math.max(0,limit),H);ctx.clip()
 ctx.beginPath()
 for(const {box:[l,t,r,b],rings} of s.patches){
  if(left+l*sx>limit||top+t*sy>H||left+r*sx<0||top+b*sy<0)continue
  for(const ring of rings){
   ctx.moveTo(left+ring[0]*sx,top+ring[1]*sy)
   for(let i=2;i<ring.length;i+=2)ctx.lineTo(left+ring[i]*sx,top+ring[i+1]*sy)
   ctx.closePath()
  }
 }
 if(s.field){ctx.fillStyle='#ff463f88';ctx.fill('evenodd')}
 ctx.lineJoin='round';ctx.strokeStyle='#08292699';ctx.lineWidth=2.6;ctx.stroke()
 ctx.strokeStyle='#64ffea';ctx.lineWidth=1.35;ctx.stroke();ctx.restore()
}
function spatialPanel(s){
 const geo=coordinates(mosaic)
 return '<div class="geoPanel">'+
 (s?.patches?'<label><span>斑块边界 · '+s.patches.length+' 块</span><input type="checkbox" id="boundaryToggle" '+(boundaries?'checked':'')+'></label>':'')+
 (s?.vectorError?'<small>'+esc(s.vectorError)+'</small>':'')+
 (geo?'<details><summary>坐标换算 · UTM '+geo.zone+'</summary><small>整图左上角为原点，首像素中心为 0.5, 0.5</small>'+
 '<select aria-label="输入坐标类型" id="geoType"><option value="px">像素 · 列 / 行</option><option value="utm">UTM · 东 / 北 (m)</option><option value="ll">WGS84 · 经度 / 纬度</option></select>'+
 '<div><input id="gx" type="number" step="any" aria-label="第一坐标" value="'+mosaic.size[0]/2+'"><input id="gy" type="number" step="any" aria-label="第二坐标" value="'+mosaic.size[1]/2+'"></div><output id="converted"></output></details>':
 '<small>'+(mosaic.relative?'无地理参考，仅显示像素位置':'当前坐标系无法换算，仅显示像素位置')+'</small>')+
 (s?.patches?.length&&geo?'<button class="secondary" id="saveSpatial">导出边界与方向 · GeoJSON</button><small>方向点按一致性阈值筛选 · WGS84</small>':'')+'</div>'
}
function describePoint(p,geo){
 const fmt=(v,n)=>v.map(x=>x.toFixed(n)).join(' / ')
 return '像素 '+fmt(p,2)+(geo?'\nUTM '+geo.zone+'  '+fmt(geo.utm(p),3)+' m\n经纬度 '+fmt(geo.lonlat(p),8):'')
}
function convertPosition(){
 const output=$('#converted')
 if(!output)return
 const geo=coordinates(mosaic),type=$('#geoType').value
 try{
  const input=[$('#gx').valueAsNumber,$('#gy').valueAsNumber]
  if(!input.every(Number.isFinite)||type==='ll'&&(Math.abs(input[0])>180||Math.abs(input[1])>90))throw Error()
  const p=type==='px'?input:geo.pixel(input,type)
  if(!p.every(Number.isFinite))throw Error()
  output.textContent=p.some((v,i)=>v< -1e-6||v>mosaic.size[i]+1e-6)?'坐标超出当前 DOM':describePoint(p,geo)
 }catch{output.textContent='请输入有效坐标'}
}
const coordinateBar=document.createElement('div')
coordinateBar.id='coordinateBar';map.append(coordinateBar)
let pointer=null
map.addEventListener('pointermove',e=>{
 pointer=e.target.closest('#technology,#monitor,button,input,#mini')?null:[e.clientX,e.clientY]
 scheduleAxes()
})
map.addEventListener('pointerleave',()=>{pointer=null;updateCursor()})
function updateCursor(){
 coordinateBar.hidden=true
 $('#strip').style.display=''
 if(!pointer||(!entryPlan&&page!==1)||demo()||!mosaic)return
 const rect=scene.getBoundingClientRect()
 const x=(pointer[0]-rect.left)*mosaic.size[0]/rect.width,y=(pointer[1]-rect.top)*mosaic.size[1]/rect.height
 if(!(x>=0&&y>=0&&x<mosaic.size[0]&&y<mosaic.size[1]))return
 const geo=coordinates(mosaic)
 let text=describePoint([x,y],geo)
 const patch=entryPlan?entryPlan.scan?.patchAt(x,y):scanVisible()&&scanState.patchAt?.(x,y)
 if(patch){
  let nearest=null,dist=Infinity
  for(const sample of patch.samples){
   const z=(sample.x-x)**2+(sample.y-y)**2
   if(sample.score>=minCoherence&&z<dist){nearest=sample;dist=z}
  }
  text+='\n斑块 #'+patch.id+' · '+patch.pixels+' px²'
  if(nearest&&geo)text+=nearest.directed?' · 最近点格网方位 '+nearest.gridBearing.toFixed(1)+'°':' · 格网主轴 '+nearest.gridAxis.toFixed(1)+'°'
  else if(!nearest)text+=' · 暂无有效方向点'
 }
 $('#strip').style.display='none'
 coordinateBar.textContent=text;coordinateBar.hidden=false
}
function spatialCollection(s,threshold){
 const geo=coordinates(s.source)
 if(!geo)throw Error('缺少可用的地理参考')
 const features=s.patches.map(({id,rings,pixels})=>{
  const coordinates=rings.map(r=>{
   const path=[]
   // GeoJSON exterior is counterclockwise, interior rings clockwise.
   for(let i=0;i<r.length;i+=2)path.push(geo.lonlat([r[i],r[i+1]]))
   const t=s.source.transform
   if(t[1]*t[5]-t[2]*t[4]<0)path.reverse()
   path.push(path[0]);return path
  })
  return {type:'Feature',properties:{patchId:id,pixels},geometry:{type:'Polygon',coordinates}}
 })
 for(const sample of s.directions)if(sample.score>=threshold){
  features.push({type:'Feature',properties:{...sample,utmEPSG:geo.code},geometry:{type:'Point',coordinates:geo.lonlat([sample.x,sample.y])}})
 }
 return {type:'FeatureCollection',model:s.model,threshold,sourceCRS:s.source.crs,transform:s.source.transform,features}
}
panel.addEventListener('input',e=>{
 if(e.target.id==='boundaryToggle'){boundaries=e.target.checked;scheduleAxes()}
 if(e.target.closest('.geoPanel'))convertPosition()
})
panel.addEventListener('toggle',e=>{if(e.target.closest('.geoPanel'))convertPosition()},true)
panel.addEventListener('click',e=>{
 if(e.target.id!=='saveSpatial'||!scanVisible())return
 try{
  const json=JSON.stringify(spatialCollection(scanState,minCoherence))
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([json],{type:'application/geo+json'}))
  a.download='lodging-'+model+'.geojson';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }catch(e){tell('导出失败，请检查坐标系或影像大小')}
})
