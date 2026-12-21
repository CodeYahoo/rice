// Trace cell edges with foreground on the right. Bits 1 and 2 mark visited
// east/west edges in the working mask, after the original TIFF has been sealed.
function vectorize(mask,W,H,expected){
 const inside=(x,y)=>x>=0&&y>=0&&x<W&&y<H&&mask[y*W+x]!==255&&(mask[y*W+x]&1)
 const dx=[1,0,-1,0],dy=[0,1,0,-1]
 const right=[[0,0],[-1,0],[-1,-1],[0,-1]]
 const shapes=[],holes=[]
 let vertices=0,area=0
 function emit(points){
  const xy=[],box=[W,H,0,0]
  let sum=0
  for(let i=0;i<points.length;i++){
   const [x,y]=points[i],[u,v]=points[(i+1)%points.length],[a,b]=points[(i+points.length-1)%points.length]
   sum+=x*v-y*u
   if((a===x&&x===u)||(b===y&&y===v))continue
   xy.push(x,y)
   box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y)
   box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y)
  }
  area+=sum/2
  const ring=new Int32Array(xy)
  if(sum>0)shapes.push({id:shapes.length+1,box,rings:[ring],pixels:sum/2})
  else holes.push({ring,pixels:-sum/2})
 }
 function trace(x,y,d){
  const start=[x,y,d],stack=[],seen=new Map()
  // Split vertex contacts into simple rings so holes never share a crossing.
  function corner(){
   const key=y*(W+1)+x
   if(seen.has(key)){
    const part=stack.splice(seen.get(key))
    for(const [u,v] of part)seen.delete(v*(W+1)+u)
    emit(part)
   }
   seen.set(key,stack.length);stack.push([x,y])
   if(++vertices>1500000)throw Error('边界过于复杂，请分地块处理')
  }
  do{
   if(!(d&1))mask[(y+right[d][1])*W+x+right[d][0]]|=d===0?2:4
   x+=dx[d];y+=dy[d]
   const turn=(d+1)%4
   const left=(d+3)%4
   const next=!inside(x+right[d][0],y+right[d][1])?turn:
    inside(x+right[left][0],y+right[left][1])?left:d
   if(d!==next)corner()
   d=next
  }while(x!==start[0]||y!==start[1]||d!==start[2])
  if(stack.length)emit(stack)
 }
 for(let i=0;i<mask.length;i++){
  if(!mask[i]||mask[i]===255)continue
  if(!(mask[i]&2)&&(i<W||!mask[i-W]||mask[i-W]===255))trace(i%W,Math.floor(i/W),0)
  if(!(mask[i]&4)&&(i>=mask.length-W||!mask[i+W]||mask[i+W]===255))trace(i%W+1,Math.floor(i/W)+1,2)
 }
 if(area!==expected)throw Error('边界面积校验失败')
 const index=patchIndex(shapes)
 for(const {ring:r,pixels} of holes){
  // Sample a cell just inside the hole, on the left of its first segment.
  const u=Math.sign(r[2]-r[0]),v=Math.sign(r[3]-r[1])
  const parent=index(r[0]+(u+v)/2,r[1]+(v-u)/2)
  if(!parent)throw Error('内环归属校验失败')
  parent.rings.push(r);parent.pixels-=pixels
 }
 return shapes
}

// A row index keeps point lookups local. All rings are implicit closed loops.
function patchIndex(shapes){
 const rows=new Map()
 for(const shape of shapes){
  for(let j=shape.box[1]>>8;j<=shape.box[3]>>8;j++){
   if(!rows.has(j))rows.set(j,[])
   rows.get(j).push(shape)
  }
 }
 function contains(r,x,y){
  let hit=false
  for(let i=0,j=r.length-2;i<r.length;j=i,i+=2){
   if((r[i+1]>y)!==(r[j+1]>y)&&x<r[i])hit=!hit
  }
  return hit
 }
 return (x,y)=>{
  let found=null
  for(const shape of rows.get(y>>8)||[]){
   const [l,t,r,b]=shape.box
   if(x<l||x>=r||y<t||y>=b)continue
   if(shape.rings.reduce((v,ring)=>v!==contains(ring,x,y),false)&&(!found||shape.pixels<found.pixels))found=shape
  }
  return found
 }
}
if(typeof module!=='undefined')module.exports={vectorize,patchIndex}
