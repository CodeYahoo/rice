// GeoTIFFs stay in this browser. Keep the original File and a separate display raster.
class ImportError extends Error {}
function ensureDOM(test,message){if(!test)throw new ImportError(message)}
function spatialInfo(image){
 const fd=image.getFileDirectory(),keys=image.getGeoKeys()||{}
 const matrix=fd.ModelTransformation,scale=fd.ModelPixelScale,tie=fd.ModelTiepoint
 let transform
 if(matrix?.length>=16)transform=[matrix[3],matrix[0],matrix[1],matrix[7],matrix[4],matrix[5]]
 else if(scale&&tie)transform=[tie[3]-tie[0]*scale[0],scale[0],0,tie[4]+tie[1]*scale[1],0,-scale[1]]
 ensureDOM(transform?.every(Number.isFinite)&&transform[1]*transform[5]!==transform[2]*transform[4],'文件缺少有效的地理变换，请导入内嵌地理参考的 GeoTIFF。')
 if(keys.GTRasterTypeGeoKey===2){
  transform[0]-=(transform[1]+transform[2])/2
  transform[3]-=(transform[4]+transform[5])/2
 }
 const projected=keys.ProjectedCSTypeGeoKey||keys.GTModelTypeGeoKey===1
 const code=projected?keys.ProjectedCSTypeGeoKey:keys.GeographicTypeGeoKey
 const crs=code&&code!==32767?'EPSG:'+code:projected?'自定义投影':'坐标系未标明'
 const band=Math.floor(code/100),num=code%100
 const zone=[326,327].includes(band)&&num>=1&&num<=60?num+(band===326?'N':'S'):''
 const unit=projected?({9001:'m',9002:'ft',9003:'US ft'}[keys.ProjLinearUnitsGeoKey]||(zone||code===3857?'m':'投影单位')):(code===4326||keys.GeogAngularUnitsGeoKey===9102?'°':'坐标单位')
 const dx=Math.hypot(transform[1],transform[4]),dy=Math.hypot(transform[2],transform[5])
 const fmt=v=>Number(v.toPrecision(5))
 return {crs,zone,transform,spacing:fmt(dx)+(fmt(dx)===fmt(dy)?'':' × '+fmt(dy))+' '+unit+'/px'}
}

async function decodeDOM(file){
 updateTask(2,'读取 GeoTIFF 文件头')
 const tif=await GeoTIFF.fromBlob(file)
 const first=await tif.getImage(),W=first.getWidth(),H=first.getHeight()
 const geo=spatialInfo(first)
 incoming={size:[W,H],...geo,imported:true,bands:first.getSamplesPerPixel(),bits:first.getFileDirectory().BitsPerSample[0],mb:(file.size/1048576).toFixed(2)}
 ensureDOM(W>0&&H>0,'影像尺寸无效')
 const ratio=Math.min(1,3072/Math.max(W,H))
 const canvas=document.createElement('canvas')
 canvas.width=Math.max(1,Math.round(W*ratio));canvas.height=Math.max(1,Math.round(H*ratio))
 const ctx=canvas.getContext('2d')
 updateTask(6,'检查坐标系与概览层')
 let image=first
 const count=await tif.getImageCount()
 for(let i=1;i<Math.min(count,24);i++){
  const candidate=await tif.getImage(i)
  const w=candidate.getWidth(),h=candidate.getHeight()
  if(w>=canvas.width&&h>=canvas.height&&w<image.getWidth()&&Math.abs(w/h-W/H)<.01*W/H&&
     candidate.getFileDirectory().PhotometricInterpretation===first.getFileDirectory().PhotometricInterpretation)image=candidate
 }
 const fd=image.getFileDirectory(),width=image.getWidth(),height=image.getHeight()
 const photo=fd.PhotometricInterpretation,n=image.getSamplesPerPixel(),bits=fd.BitsPerSample[0]
 const gray=photo===0||photo===1
 ensureDOM((gray||(photo===2&&n>=3))&&[8,16].includes(bits)&&(!fd.SampleFormat||fd.SampleFormat[0]===1),'当前支持 8/16 位无符号 RGB 或灰度正射影像。')
 const colors=gray?1:3,alpha=n>colors&&[1,2].includes(fd.ExtraSamples?.[0])
 const bands=colors+(alpha?1:0),samples=Array.from({length:bands},(_,i)=>i)
 const nodata=image.getGDALNoData()
 const tw=image.getTileWidth(),th=image.getTileHeight()
 ensureDOM(tw*th*n*bits/8<256*1024*1024,'单块影像过大，请先将 GeoTIFF 转为分块存储。')
 const stepX=Math.max(tw,Math.floor(2048/tw)*tw),stepY=Math.max(th,Math.floor(512/th)*th)
 const total=Math.ceil(width/stepX)*Math.ceil(height/stepY)
 let done=0
 for(let y=0;y<height;y+=stepY)for(let x=0;x<width;x+=stepX){
  const r=Math.min(x+stepX,width),b=Math.min(y+stepY,height)
  const ox=Math.round(x*canvas.width/width),oy=Math.round(y*canvas.height/height)
  const w=Math.round(r*canvas.width/width)-ox,h=Math.round(b*canvas.height/height)-oy
  done++
  if(!w||!h)continue
  const px=await image.readRasters({window:[x,y,r,b],samples,interleave:true,width:w,height:h})
  const block=ctx.createImageData(w,h),rgba=block.data,div=bits===16?257:1
  for(let k=0,j=0;k<w*h*4;k+=4,j+=bands){
   const red=px[j],green=gray?red:px[j+1],blue=gray?red:px[j+2]
   if(nodata!=null&&red===nodata&&green===nodata&&blue===nodata)continue
   rgba[k]=photo===0?255-red/div:red/div
   rgba[k+1]=gray?rgba[k]:green/div;rgba[k+2]=gray?rgba[k]:blue/div
   rgba[k+3]=alpha?px[j+colors]/div:255
  }
  ctx.putImageData(block,ox,oy)
  updateTask(8+Math.floor(87*done/total),'解码影像块 '+done+' / '+total)
 }
 updateTask(97,'生成预览图')
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
 ensureDOM(blob,'浏览器无法生成预览图')
 return {...geo,size:[W,H],bands:first.getSamplesPerPixel(),bits,imported:true,name:file.name,
  file,previewUrl:URL.createObjectURL(blob),downloadUrl:URL.createObjectURL(file)}
}

async function importDOM(file){
 if(!file||busy)return
 page=0;example=false;problem='';busy=true
 beginMonitor('导入 DOM')
 updateTask(1,'打开本地文件')
 render()
 try{
  const next=await decodeDOM(file)
  invalidate()
  for(const item of local)if(item.file)URL.revokeObjectURL(item.url)
  local=[{name:file.name,url:next.previewUrl,restored:true,mb:(file.size/1048576).toFixed(2)}]
  mosaic=next;preview=true;idx=0
 }catch(e){
  problem=e instanceof ImportError?e.message:'无法读取该 GeoTIFF。请检查文件、波段和压缩格式。'
  console.warn(e)
 }finally{
  incoming=null;busy=false;finishMonitor();render()
 }
}

const monitor=$('#monitor')
let incoming=null
let jobStart=0,elapsed=0,jobName='',tick
function beginMonitor(name){
 jobStart=performance.now();elapsed=0;jobName=name
 clearInterval(tick)
 tick=setInterval(()=>{elapsed=performance.now()-jobStart;refreshMonitor()},500)
}
function finishMonitor(){
 clearInterval(tick);elapsed=performance.now()-jobStart
 if(!problem)progress=100
}
function refreshMonitor(){
 const m=incoming||(seeingDOM()?mosaic:null)
 const rows=[]
 const addRow=(name,v)=>rows.push('<div><span>'+name+'</span><b>'+esc(String(v))+'</b></div>')
 if(items().length||incoming){
  addRow('数据来源',m?.imported?'本地 GeoTIFF':demo()?'单图示例':local.length?'本地任务':group().title)
  addRow('影像尺寸',m?m.size.join(' × ')+' px':base.naturalWidth?base.naturalWidth+' × '+base.naturalHeight+' px':'读取中')
  if(m&&!m.relative){
   addRow('坐标系',m.crs)
   addRow('像元大小',m.spacing||(m.transform[1]*100).toFixed(2)+' cm/px')
   if(m.imported)addRow('波段 / 位深',m.bands+' 波段 · '+m.bits+' bit')
   if(m.mean_reprojection_px!=null)addRow('重投影误差',m.mean_reprojection_px.toFixed(3)+' px')
  }
  if(m?.registered)addRow('参与航片',m.registered+' 张')
  if(!m&&!demo())addRow('当前航片',(idx+1)+' / '+items().length+' 张')
  if((!m||m.imported)&&(incoming?.mb||current().mb))addRow('文件大小',(incoming?.mb||current().mb)+' MB')
  if(!m&&!local.length&&!demo())addRow('航片类型',group().result?'实测 · RTK':'模拟 · 无地理坐标')
 }
 if(page===1)addRow('检测模型',modelLabel())
 const scan=scanVisible()?scanState:null
 if(scan){
  addRow('计算方式',scan.backend)
  addRow('已合并窗口',scan.done+' / '+scan.total)
  addRow('纹理采样点',scan.axisSamples.toLocaleString()+' 处')
 }
 if(page===2){addRow('机型','久保田 PRO888GM');addRow('割幅',entrySettings.cutWidthM+' m')}
 const fieldInfo=page===2&&seeingDOM()?parcels.info():null
 if(fieldInfo){addRow('候选田块',fieldInfo.count+' 块');addRow('主田块',fieldInfo.main?'田块 '+fieldInfo.main:'未选定')}
 const active=busy||problem
 if(entryPlan?.geo?.virtual)addRow('模拟 GSD',(entryPlan.geo.gsd*100).toFixed(3)+' cm/px')
 const value=entryPlan?.status?.percent??(fieldInfo?(fieldInfo.working?40:100):scan?(scan.complete?100:Math.min(99,Math.floor(scan.done*100/scan.total))):active?progress:page===0&&m?100:0)
 const text=entryPlan?.status?.label|| (entryPlan?(entryPlan.route?'全田路径预览完成':'入田口待现场核验'):fieldInfo?fieldInfo.status:scan?scan.message:problem?'处理失败':busy?stage:page===1?(demo()?'已显示历史识别结果':m?'等待开始识别':'请先拼接或导入 DOM'):page===2?(demo()?'示例路径回放':'待接入路径规划'):m?.imported?'DOM 导入完成':m?.prepared?'预计算成果已加载':m?.relative?'浏览器拼接完成':m?'正射影像已就绪':items().length?'等待开始拼接':'等待导入航片')
 $('#details').innerHTML=rows.join('')
 const status=entryPlan?.status
 let pair=$('#flowMonitor')
 if(status){
  if(!pair){
   pair=document.createElement('div');pair.id='flowMonitor'
   $('#meter').after(pair)
   pair.innerHTML='<div class="flowBars"></div><div class="flowTitle"><b>计算记录</b><span>0 / '+harvestStages.length+' 已完成</span></div>'+logBox(entryPlan)
  }
  pair.querySelector('.flowBars').innerHTML=dualMeters(status)
 }else pair?.remove()
 $('#phase').textContent=status?stageNumber(status.i)+' / 0'+harvestStages.length+'　'+text:text
 $('#percent').textContent=problem?'—':value+'%'
 $('#meter').value=value
 $('#duration').textContent=entryPlan?.status?(entrySettings.paced?'浏览器本地计算 · 分阶段演示':'浏览器本地计算'):entryPlan?.route?'纯计算耗时 · '+entryPlan.route.data.computeMs.toFixed(0)+' ms':scan?'整图识别 · '+(scan.ms/1000).toFixed(1)+' s':(active||(!page&&m))&&jobName?jobName+' · '+(elapsed/1000).toFixed(1)+' s':steps[page]
 monitor.classList.toggle('failed',!!problem)
}
const tech=document.createElement('section')
tech.id='technology'

tech.setAttribute('aria-label','技术细节')
tech.innerHTML='<div id="techGrip">技术细节 <strong></strong><button aria-label="最小化技术细节" title="最小化">−</button></div><div id="techBody"></div>'
map.append(tech)

function technique(title,body){
 return '<h3>'+title+'</h3><p>'+body+'</p>'
}
function mosaicMethod(){
 const solve=technique('定位与投影','读取航片的 EXIF / XMP 定位和相机参数。根据整组中心经纬度选择 UTM 分带和南北半球，用 PyProj 将经纬度转换为米制坐标。')+
 technique('特征匹配与空三解算','COLMAP 提取 SIFT 特征，对航片两两匹配。利用同名点恢复相机姿态和稀疏三维点，再结合相机定位约束完成平差与绝对定向。')+
 technique('正射校正与融合','根据稀疏点高程估计地表，利用 OpenCV 将地面网格反投影到各张原片并重采样。靠近光轴且远离边缘的像素权重更高。融合后输出带坐标的 GeoTIFF。')
 if(mosaic?.imported||incoming)return '<b>直接导入 · 浏览器本地读取</b>'+
 technique('读取地理参考','GeoTIFF.js 解析影像尺寸、投影和像元位置。直接使用已有正射成果，跳过特征匹配和空三解算。')+
 technique('分块预览','分块读取原始波段并缩小生成预览。倒伏识别会重新读取原图窗口，排除透明和无数据像素。')
 const sample=mosaic?mosaic.relative:!local.length&&!group().result
 const ready=mosaic?mosaic.prepared:!local.length&&group().result&&selected.length===group().rows.length
 if(sample&&(mosaic?mosaic.wide:fieldLayouts[selected[0]?.layout]?.wide))return '<b>宽幅示例 · 浏览器拼接</b>'+
 technique('旋转与排列','三张宽幅影像分别顺时针旋转 90°，按已核实的上下顺序连接。')+
 technique('裁切输出','按田埂和道路范围裁取 3570 × 8990 像素。无实测坐标，输出为 PNG。')
 if(sample)return '<b>模拟航片 · 浏览器拼接</b>'+
 technique('预先配准','离线用 SIFT 提取重叠区域的特征点，使用 RANSAC 剔除误匹配。网站随示例提供配准参数。')+
 technique('像素变换与接缝羽化','按多条航带的配准参数映射原片，输出与候选图相同的裁幅。重叠区优先使用靠近影像中心的像素。模拟定位无法用于测绘，输出为无坐标 PNG。')+
 '<details><summary>带定位航片如何生成 DOM？</summary>'+solve+'</details>'
 return (ready?'<b>实测示例 · 已预先解算</b><p>点击拼接直接加载随网站提供的 DOM。以下为成果制作流程。</p>':'<b>实测航片 · 本机拼接服务</b><p>常规定位航片按下列流程处理。若文件指纹匹配内置模拟航带，则切换到浏览器像素拼接。</p>')+solve
}
function methodText(){
 if(page===0)return mosaicMethod()
 if(page===2&&entryPlan){
  const {route,plot,geo}=entryPlan
  const section=(title,body,open=false)=>'<details'+(open?' open':'')+'><summary>'+title+'</summary><p>'+body+'</p></details>'
  return '<b>田块 '+plot.id+' · '+(route?'全田作业路径':'入田口与作业原则')+'</b>'+
   '<p>先开边，再向心回转。小斑块随正常稻收割，狭窄余区往复补割，最后定向收割大倒伏斑块。</p>'+
   (route?'':section('田块识别与编辑','从植被覆盖、田埂暗线及田块朝向提取边界，按面积推荐主田块。近景适合稻株纹理清晰的影像，常规适合多田块全景。可手绘或修改，保存后重新推荐入口。金色圆点表示其他田块的入口。'))+
   section('01　坐标与田内斑块',(geo?.virtual?'以图像左下角为虚拟原点，向右、向上为正。按假设宽度除以像素宽度估算 GSD，可手动修改。局部米制坐标、面积和距离均为模拟值。':'按 DOM 的地理参考转换到 UTM 平面，以米计算。')+'按田界裁剪倒伏掩膜，重新拆分连通斑块。面积达到阈值的斑块作为避让区。')+
   section('02　入口推荐与可达范围','沿边界采样，比较外侧疑似道路、与田角的距离、田内倒伏及扣除机宽余量后的连通区域大小。建议人工复核。计算距边界与避让区的欧氏距离，按机宽的一半加网格余量留出净距。先确定田界内可通行范围，再按倒伏避让净距将正常稻分区，从入田口所在区开始作业。',!route)+
   section('03　开边与向心回转','按割幅的 1/16 建立约 10.75 cm 网格，从外到内提取等距线。前 1～3 层用于开边，后续继续向心回转。相邻线间距约 1.61 m，给 1.72 m 割幅留约 11 cm 重叠。',!!route)+
   section('04　往复补割与转移','沿窄区长边交替补割，复查遗漏网格并横向补割。区内优先绕开倒伏斑块，分区隔断时在田界净距内搜索短通道，必要时提前收割局部倒伏稻。转移时先检查直连净距，受阻时在可达网格中用广度优先搜索绕行，再简化折线。')+
   section('05　倒伏区定向收割','正常稻作业结束后，按邻近顺序选斑块，用复核后的方向点按一致性加权，比较顺向、侧向和斑块长轴的平行割线。方向优先级越高越偏向顺收，越低越注重少转弯和短转移。方向不足时按长轴布线。',!!route)+
   section('06　覆盖率与适用范围','正常稻、倒伏区和全田分别统计割幅扫过的网格，转移与倒车不计覆盖。当前路径未验证整车扫掠、转弯半径、倒车或地面障碍，不可下发。')
 }
 if(page===2&&seeingDOM())return '<b>田块边界 · 浏览器本地提取</b>'+
 technique('候选区域','在 DOM 上按黄绿色植被覆盖率寻找连通区域，过滤碎片和低纹理水面。按田块朝向拟合矩形，结合连续暗线和沟渠拆分相邻田块。')+
 technique('识别尺度','自动模式根据植被相邻像素的绿色通道差异选择处理尺度。近景模式先做邻域平均，减弱稻叶细纹，再搜索较宽和倾斜的田埂。常规模式保留较细的分隔线。显示缩放不影响计算。')+
 technique('面积与主田块','用整图坐标记录顶点。有地理参考时换算到 UTM 平面计算面积，其余按像素面积比较。首次提取后按面积编号，优先选择最大田块。')+
 technique('人工复核','阴影、输电塔、收割后的裸地和不规则田埂会影响自动框。请逐块核对，手动修改顶点。仅导出当前选中田块，本次编辑保留到更换影像或刷新。')
 if(page===2)return '<b>路径规划</b><p>请先拼接或导入 DOM，并完成倒伏识别。</p>'
 return (demo()?'<b>历史单图 · 预计算结果</b><p>以下流程适用于拼接或导入的整幅 DOM。历史单图不运行方向计算。</p>':'<b>浏览器推理 · '+modelLabel()+'</b>')+
 technique('整图分割','按 '+windowSize+' × '+windowSize+' 像素滑窗，重叠 12.5%。每窗缩放至 512 × 512，由 ONNX Runtime Web 推理。将概率插值回原图，保留窗口核心区，概率超过 0.5 的有效像素标为倒伏。')+
 technique('纹理提取与结构张量','仅在倒伏斑块内部读取原图亮度。用 Sobel 型算子求水平和竖直梯度，加权汇总梯度平方与乘积，构成二维结构张量。较小特征值对应的方向沿着水稻纹理。')+
 technique('斑块与地理坐标','沿整图倒伏像元外缘提取四连通斑块，保留孔洞。以像元中心关联方向点和斑块编号，用原始仿射变换与 Proj4js 换算坐标。方位角从 UTM 格网北顺时针计量。')+
 technique('一致性筛选','两个特征值的差与和之比越大，纹理走向越集中。提高阈值可隐藏杂乱区域的箭头。过窄或纹理太弱的斑块会被跳过。')+
 '<p class="caution">黄色箭头表示局部纹理方向估计，实际根穗朝向需现场核验。</p>'
}
function refreshTechnology(){
 $('#techGrip strong').textContent=steps[page]
 const body=$('#techBody'),html=methodText()
 if(body.dataset.content!==html){
  body.innerHTML=html;body.dataset.content=html;body.scrollTop=0
 }
}
function floatingPanel(box,grip){
 function place(x,y){
  box.style.left=Math.max(0,Math.min(map.clientWidth-box.offsetWidth,x))+'px'
  box.style.top=Math.max(0,Math.min(map.clientHeight-box.offsetHeight,y))+'px'
 }
 box.onpointerdown=e=>e.stopPropagation()
 box.onwheel=e=>e.stopPropagation()
 const toggle=grip.querySelector('button'),body=grip.nextElementSibling
 const label=box.getAttribute('aria-label')
 toggle.setAttribute('aria-controls',body.id)
 function setExpanded(open){
  body.hidden=!open
  toggle.setAttribute('aria-expanded',String(open))
  toggle.title=(open?'折叠':'展开')+label
  toggle.setAttribute('aria-label',toggle.title)
  toggle.textContent=open?'−':'+'
 }
 setExpanded(true)
 toggle.onclick=()=>setExpanded(body.hidden)
 grip.onpointerdown=e=>{
  if(e.target.closest('button'))return
  const dx=e.clientX-box.offsetLeft,dy=e.clientY-box.offsetTop
  grip.setPointerCapture(e.pointerId)
  grip.onpointermove=p=>place(p.clientX-dx,p.clientY-dy)
 }
 grip.onlostpointercapture=()=>grip.onpointermove=null
 const observer=new ResizeObserver(()=>{
  if(!box.hidden&&box.style.left)place(box.offsetLeft,box.offsetTop)
 })
 observer.observe(map);observer.observe(box)
}
floatingPanel(tech,$('#techGrip'))
floatingPanel(monitor,$('#grip'))
startApp()
