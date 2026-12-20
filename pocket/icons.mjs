import {PNG} from 'pngjs'
import {writeFileSync} from 'node:fs'
for(const n of [192,512]){
  const img=new PNG({width:n,height:n})
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const a=(x+.5)/n-.5,b=(y+.5)/n-.5
    const r=Math.hypot(a,b)
    let c=r<.35?(b>.12?'fd784a':'ffcf50'):'065447'
    for(const [i,h]of [.04,.11,.193,.09,.04].entries()){
      if(Math.hypot(a-(i-2)*.098,Math.max(0,Math.abs(b)-h))<.031)c='102a24'
    }
    img.data.writeUInt32BE(parseInt(c+'ff',16),(y*n+x)*4)
  }
  writeFileSync(new URL('src/icon-'+n+'.png',import.meta.url),PNG.sync.write(img))
}
