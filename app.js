const $=s=>document.querySelector(s)
const icons={
 trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .4-1 2M12 17h.1',
 expand:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
 upload:'M4 16a5 5 0 0 1 1-9 7 7 0 0 1 13 1 4.5 4.5 0 0 1 1 9M12 22V11m-4 4 4-4 4 4',
 arrow:'M3 12h18m-7-7 7 7-7 7',back:'M21 12H3m7-7-7 7 7 7',
 plus:'M5 12h14M12 5v14',minus:'M5 12h14',
 fit:'M2 8V3h5M17 3h5v5M22 16v5h-5M7 21H2v-5M7 8h10v8H7z',
 reset:'M3 10a9 9 0 1 1 2 8M3 4v6h6',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 photo:'M3 3h18v18H3zM3 16l6-5 4 4 3-3 5 5M16 8h.1',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 check:'M4 12l5 5L20 6',x:'M5 5l14 14M19 5 5 19',
 down:'M12 2v13m-5-5 5 5 5-5M3 16v5h18v-5',
 play:'M6 3v18l15-9z',pause:'M8 4v16M16 4v16',
 focus:'M12 1v4m0 14v4M1 12h4m14 0h4M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
}
const icon=k=>'<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+icons[k]+'"/></svg>'
const btn=(a,k,t)=>'<button data-action="'+a+'" title="'+t+'" aria-label="'+t+'">'+icon(k)+'</button>'
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const map=$('#map'),base=$('#base'),panel=$('#panel'),scene=$('#scene'),layer=$('#layer')
const steps=['航片拼接','倒伏感知','路径规划']
let page=0,idx=0,local=[],model='deeplab',alpha=55,mode=1
let zoom=1,x=0,y=0,w=1,h=1,timer
const catalog=fields.map((rows,i)=>({rows,title:'示例地块'+(i+1)}))
catalog.push({...surveyExample,title:'示例地块4'})
// Extension hook: return entries with title, rows [{name,url,mb}] and a packaged result, or registered pixel transforms.
window.riceService.listMoreExamples ??= async()=>[]
const group=()=>catalog[field]
async function moreExamples(){
 const box=$('#catalog'),list=$('#choices'),hint=$('#moreHint')
 box.showModal()
 function fill(){
  list.innerHTML=catalog.map((g,i)=>`<button data-field="${i}" class="${!local.length&&field===i?'on':''}"><img src="${esc(g.rows[0].thumb||g.rows[0].url)}" alt=""><span>${esc(g.title)}<small>${g.rows.length} 张 · ${g.result?esc(g.result.crs):'无地理坐标'}</small></span>${!local.length&&field===i?icon('check'):''}</button>`).join('')
 }
 fill()
 hint.textContent='正在检查其他示例…'
 try{
  const extra=await riceService.listMoreExamples()
  for(const entry of extra){
   if(entry.title&&entry.rows?.length&&!catalog.some(g=>g.title===entry.title))catalog.push(entry)
  }
  if(box.open)fill()
  hint.textContent=extra.length?'':'当前共有 4 组示例，后续将继续添加。'
 }catch{hint.textContent='其他示例暂时不可用，可选择内置示例。'}
}
let field=0,selected=fields[0].slice(),example=false
const demo=()=>page===1&&example
const items=()=>demo()?samples:local.length?local:selected
const src=i=>items()[i].url||'assets/'+items()[i].asset+'.jpg'
const current=()=>items()[idx]||{name:'暂无航片',mb:0}
function chooseField(i){
 invalidate()
 for(const s of local)if(s.file)URL.revokeObjectURL(s.url)
 local=[];idx=0;field=i;selected=group().rows.slice();example=false;page=0;show()
}
function tell(t){clearTimeout(timer);$('#toast').textContent=t;timer=setTimeout(()=>$('#toast').textContent='',3000)}
let preview=false
const inPreview=()=>page===0&&preview
function show(){
 preview=false
 if(!items().length){render();return}
 base.src=src(idx);$('#mini img').src=src(idx)
 base.alt=current().name
 base.onload=()=>{reset();meta()}
 base.onerror=()=>tell('无法解码此文件，请选择有效的 JPG、PNG 或 WebP')
 render();reset()
}
function meta(){
 refreshMonitor()
 if(!items().length){$('#strip').textContent='请恢复本组或导入航片';return}
 if(seeingDOM()&&mosaic.relative){
  $('#strip').innerHTML=icon('layers')+'<b>拼接图</b><span>'+mosaic.size.join(' × ')+' px</span><span>无地理坐标</span>'
  return
 }
 if(seeingDOM()){
  $('#strip').innerHTML=icon('layers')+'<b>'+esc(mosaic.name||'DOM.tif')+'</b><span>'+mosaic.size.join(' × ')+' px</span><span>'+mosaic.crs+'</span>'
  return
 }

 $('#strip').innerHTML=icon('photo')+'<b>'+esc(current().name)+'</b><span>'+(demo()?'4096 × 4096':base.naturalWidth+' × '+base.naturalHeight)+' px</span><span>'+current().mb+' MB</span>'
}
function reset(fit=inPreview()||seeingDOM()){
 const W=map.clientWidth,H=map.clientHeight,r=seeingDOM()?mosaic.size[0]/mosaic.size[1]:base.naturalWidth/base.naturalHeight||1
 w=Math.min(W,H*r);h=w/r
 zoom=fit?1:Math.max(W/w,H/h);x=y=0;position()
}
function position(){
 scheduleAxes()
 const W=map.clientWidth,H=map.clientHeight,a=w*zoom,b=h*zoom
 const clamp=(v,m)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,m))
 x=clamp(x,entryPlan?a/2:(a-W)/2);y=clamp(y,entryPlan?b/2:(b-H)/2)
 scene.style.cssText='width:'+a+'px;height:'+b+'px;left:'+((W-a)/2+x)+'px;top:'+((H-b)/2+y)+'px'
 $('#mini').style.aspectRatio=w/h
 const mw=Math.min(1,W/a),mh=Math.min(1,H/b)
 $('#mini i').style.cssText='width:'+mw*100+'%;height:'+mh*100+'%;left:'+((1-mw)/2-x/a)*100+'%;top:'+((1-mh)/2-y/b)*100+'%'
 parcels.renderMap()
 $('#zoom').textContent=Math.round(zoom*100)+'%'
}
function scale(f,u=0,v=0){
 let next=Math.max(0.5,Math.min(Math.max(16,map.clientWidth/w,map.clientHeight/h)*2,zoom*f))
 x=u+(x-u)*next/zoom;y=v+(y-v)*next/zoom;zoom=next;position()
}
new ResizeObserver(()=>reset()).observe(map)
map.onwheel=e=>{e.preventDefault();const r=map.getBoundingClientRect();scale(Math.exp(-e.deltaY*.0015),e.clientX-r.x-r.width/2,e.clientY-r.y-r.height/2)}
const fingers=new Map()
map.onpointerdown=e=>{if(e.target.closest('button,input,[data-point]'))return;map.setPointerCapture(e.pointerId);fingers.set(e.pointerId,e)}
map.onpointermove=e=>{
 const p=fingers.get(e.pointerId);if(!p)return
 const q=[...fingers.values()].find(a=>a!==p)
 if(q){const dist=a=>Math.hypot(a.clientX-q.clientX,a.clientY-q.clientY);scale(dist(e)/Math.max(1,dist(p)))}
 else{x+=e.clientX-p.clientX;y+=e.clientY-p.clientY;position()}
 fingers.set(e.pointerId,e)
}
map.onlostpointercapture=e=>fingers.delete(e.pointerId)
function draw(){
 layer.innerHTML=''
 if(!page||!demo())return
 const mask='assets/'+current().asset+'-'+model+'.png'
 layer.innerHTML=`<defs><mask id="mask"><image href="${mask}" width="1000" height="1000"/></mask></defs>
 <g id="red"><rect width="1000" height="1000" fill="#ff4438" opacity="${alpha/100}" mask="url(#mask)"/></g>`
 $('#red').style.clipPath='inset(0 '+[100,0,50][mode]+'% 0 0)'
}
function render(){
 $('#homeLink').hidden=page===0
 $('#homeLink').disabled=busy
 map.classList.toggle('dom-view',seeingDOM())
 map.classList.toggle('empty',!items().length)
 const image=seeingDOM()?mosaic.previewUrl:items().length?src(idx):''
 const changed=base.getAttribute('src')!==image
 if(changed&&image){
  base.src=image;$('#mini img').src=image
  base.alt=seeingDOM()?'拼接成果':current().name
 }
 $('nav').innerHTML=steps.map((s,i)=>(i?'<i></i>':'')+`<button data-step="${i}" class="${i===page?'active':''}"><em>${i<page?icon('check'):i+1}</em>${s}</button>`).join('')
 $('#tools').innerHTML=btn('help','help','使用帮助')+btn('full','expand','全屏')
 $('#buttons').innerHTML=btn('plus','plus','放大')+'<small id="zoom"></small>'+btn('minus','minus','缩小')+btn('fit','fit','适应窗口')+btn('reset','reset','填满窗口')
 refreshTechnology()
 $('#caption').innerHTML=icon('layers')+['航片预览','倒伏感知','路径规划'][page]+'<span>'+(demo()?['示例航片','预计算结果','示意路径'][page]:local.length?'本地原图':esc(group().title))+'</span>'
 $('#legend').innerHTML=!page||!demo()?'':page===2?'<b></b>示例路线 <b></b>当前点':mode===2?'倒伏叠加　│　原始航片':mode===1?'<b></b>倒伏区域':'原始航片'
 panel.innerHTML=[upload,detection,route][page]()
 const back=btn('prev','back','上一步')
 const footer=$('footer')
 if(page===1)footer.innerHTML=back+scanActions()
 else if(page===2&&seeingDOM())footer.innerHTML=back+parcels.footer()
 else if(page===2)footer.innerHTML=back+'<button class="primary" data-action="home">返回首页导入影像</button>'
 else{
  footer.innerHTML=`<button class="primary" data-action="next" data-stage="2">${steps[1]} ${icon('arrow')}</button>`
  if(busy){
   $('footer').innerHTML='<button class="primary" disabled>正在处理…</button>'
  }else if(preview){
   $('#caption').innerHTML=icon('grid')+'拼接预览<span>DOM 正射影像</span>'
   if(!current().restored)$('footer').insertAdjacentHTML('afterbegin','<button class="original" data-action="original">查看原片</button>')
  }else{
   $('footer').innerHTML=`<button class="primary" data-action="stitch" data-stage="1">${mosaic?icon('grid')+' 返回拼接成果':(group().result?'加载实测 DOM':'航片拼接')}</button>`
  }
 }
 if(page===2&&seeingDOM())$('#caption').innerHTML=icon('layers')+(entryPlan?(entryPlan.route?'全田收割':'田界与入田口')+'<span>田块 '+entryPlan.plot.id+'</span>':'田块边界<span>选择与编辑</span>')
 else if(page===1&&seeingDOM())$('#caption').innerHTML=icon('layers')+'倒伏感知<span>'+modelLabel()+'</span>'
 else if(seeingDOM())$('#caption').innerHTML=icon('layers')+(mosaic.relative?'拼接预览<span>无地理坐标</span>':'正射影像<span>'+(mosaic.zone?'UTM '+mosaic.zone:esc(mosaic.crs))+'</span>')
 if(!busy&&!page&&!items().length)$('[data-action=stitch]').disabled=true
 if(busy)document.querySelectorAll('nav button,#panel button,footer button,#windowSize').forEach(b=>{
  b.disabled=!(scanning()&&(b.dataset.action==='cancelScan'||b.dataset.mode!=null))
 })
 meta();changed?reset():position();draw()
 if($('#split'))$('#split').remove()
 scanStyle()
 if(page===1&&mode===2&&demo()){
  map.insertAdjacentHTML('beforeend','<input aria-label="卷帘位置" type="range" id="split" value="50">')
  $('#split').oninput=e=>$('#red').style.clipPath='inset(0 '+(100-e.target.value)+'% 0 0)'
 }
}
function upload(){
 const importButton=`<button id="importDOM" data-action="dom">${icon('layers')} 导入 DOM · GeoTIFF</button>`
 if(mosaic?.imported)return `<h2>正射影像</h2>${importButton}<div class="dom-name">${esc(mosaic.name)}</div>${resultCard()}<button data-action="clear">返回示例</button>`
 return `<div class="import-title"><h2>在线分析</h2><button data-action="more" aria-haspopup="dialog">更多示例 <span>⌄</span></button></div>
 <div class="tabs fields">${catalog.slice(0,4).map((g,i)=>`<button data-field="${i}" class="${!local.length&&field===i?'selected':''}">示例地块${i+1}</button>`).join('')}</div>
 <button id="drop" data-action="dom">${icon('upload')}<b>点击或拖入 DOM · GeoTIFF</b><small>仅在浏览器中处理，文件不上传</small></button>
 <small class="note">在线版支持示例拼接。自有 JPG 航片请先用本机完整版拼接，再导入正射影像。</small>
 <div class="heading"><b>${local.length?'本地航片':'示例航片'} <code>${items().length}</code></b><button data-field="${field}">${local.length?'返回示例':'恢复本组'}</button></div>
 <div id="list">${items().map((s,i)=>`<div class="item ${idx===i&&!preview?'on':''}"><button data-item="${i}"><img loading="lazy" src="${s.thumb||src(i)}" alt=""><div><b>${esc(s.name)}</b><small>${s.mb} MB</small></div></button>${group().result?'':btn('remove'+i,'trash','删除 '+esc(s.name))}</div>`).join('')||'<p>已移除全部航片</p>'}</div>
 ${resultCard()}`
}
function detection(){
 const [n,t]=current()[model]||[]
 return `<h2>倒伏感知</h2><h3>检测模型</h3>
 ${['deeplab','unet'].map((m,i)=>`<button data-model="${m}" class="model ${m===model?'on':''}"><i></i>改进型 ${i?'U-Net':'DeepLabv3+'}<small>${i?'VGG16':'MobileNetV2'}</small></button>`).join('')}
 ${!demo()?scanPanel():`
 <h3>图层显示</h3><div class="tabs">${['原图','叠加','卷帘对比'].map((v,i)=>`<button data-mode="${i}" class="${mode===i?'selected':''}">${v}</button>`).join('')}</div>
 <label>倒伏区域透明度 <output id="opacityValue">${100-alpha}%</output></label><input type="range" aria-label="透明度" id="alpha" value="${100-alpha}" ${mode?'':'disabled'}>
 <h3>识别统计</h3><div class="stats"><small>倒伏像素占全图</small><strong>${(n/16777216*100).toFixed(2)}%</strong>
 <label>倒伏像素 <b>${n.toLocaleString()}</b></label><label>历史推理耗时 <b>${t.toFixed(2)} s</b></label></div>`}`
}
function route(){
 if(seeingDOM()&&(entryPlan?.status||entryPlan?.route))return harvestPanel()
 if(seeingDOM())return parcels.routePanel()
 return '<h2>路径规划</h2><p>请先拼接航片或导入 DOM，再完成倒伏感知。</p>'
}
function remove(i){
 invalidate()
 const list=local.length?local:selected
 if(list[i].file)URL.revokeObjectURL(list[i].url)
 list.splice(i,1)
 if(i<idx||idx===list.length)idx=Math.max(0,idx-1)
 if(!list.length)idx=0
}
function add(files){
 if(busy)return tell('当前任务完成或停止后可更换影像')
 const tiffs=[...files].filter(f=>/\.tiff?$/i.test(f.name)||f.type==='image/tiff')
 if(tiffs.length)return files.length===1?importDOM(tiffs[0]):tell('请单独导入一张 DOM')
 tell('在线版仅接收已拼接的 DOM，请导入单张 GeoTIFF')

}
$('#domfile').onchange=e=>{const file=e.target.files[0];e.target.value='';importDOM(file)}
document.ondragover=e=>{e.preventDefault();$('#drop')?.classList.add('over')}
document.ondragleave=e=>{if(!e.relatedTarget)$('#drop')?.classList.remove('over')}
document.ondrop=e=>{e.preventDefault();$('#drop')?.classList.remove('over');add(e.dataTransfer.files)}
panel.oninput=e=>{
 const {id,value,checked}=e.target
 if(id==='alpha'){alpha=100-value;$('#opacityValue').textContent=value+'%';if(demo())$('#red rect').setAttribute('opacity',alpha/100);else scanStyle()}
 if(id==='windowSize'&&!busy){windowSize=+value;forgetScan();render()}
 if(id==='axisToggle'){axesEnabled=checked;$('#coherence').disabled=!checked;scanStyle()}
 if(id==='coherence'){minCoherence=+value;$('#threshold').textContent=minCoherence.toFixed(2);scheduleAxes()}
 refreshMonitor()
}
$('#close').onclick=()=>$('dialog').close()
document.onclick=e=>{
 const b=e.target.closest('button,[data-point]');if(!b)return
 const {action:a,step,item,model:m,mode:v}=b.dataset
 if(a==='home'){
  if(busy)return
  leaveEntry();page=0;example=false;panel.scrollTop=0;render();reset(true);return
 }
 if(a==='help')return $('dialog').showModal()
 if(a==='full'&&!document.fullscreenEnabled)return tell("当前浏览器不支持全屏")
 if(a==='full')return (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.())?.catch(()=>tell('当前浏览器不支持全屏'))
 if(a==='more')return moreExamples()
 if(b.dataset.field!=null){$('#catalog').close();return chooseField(+b.dataset.field)}
 if(a==='scan')return runScan()
 if(a==='cancelScan')return endScan('已停止 · 仅显示已处理区域')
 if(a==='sample'){leaveEntry();example=true;idx=0;render();return}
 if(a==='dismiss'){problem='';render();return}
 if(a==='dom')return $('#domfile').click()
 if(a==='stitch'){
  if(mosaic){preview=true;render();return}
  if(!items().length)return
  return stitch()
 }
 if(a==='original'){preview=false;show();return}
 if(a==='clear')return chooseField(0)
 if(a?.startsWith('remove')){remove(+a.slice(6));show();return}
 if(item!=null){const top=$('#list').scrollTop;idx=+item;show();$('#list').scrollTop=top;return}
 if(a==='plus'||a==='minus')return scale(a==='plus'?1.25:.8)
 if(a==='fit'||a==='reset')return reset(a==='fit')
 if(step!=null&&+step>0&&!items().length)return tell('请先恢复本组或导入航片')
 if(step!=null)page=+step
 else if(a==='prev'||a==='next')page+=a==='prev'?-1:1
 else if(m){if(m!==model)forgetScan();model=m}
 else if(v!=null)mode=+v
 else return
 if(page!==2||demo())leaveEntry()
 if(page!==1)example=false
 render();panel.scrollTop=0
}
function startApp(){show()}
