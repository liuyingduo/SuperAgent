// 用 Electron 离屏渲染应用图标：玄黑圆角方 + 中央光点与圆融音波
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const html = `<html><body style="margin:0;background:transparent"><canvas id=c width=1024 height=1024></canvas><script>
const c=document.getElementById('c').getContext('2d');const S=1024,cx=512,cy=512;
function rr(x,y,w,h,r){c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath()}
rr(100,100,824,824,186);c.save();c.clip();
let g=c.createLinearGradient(0,100,0,924);g.addColorStop(0,'#141416');g.addColorStop(1,'#030303');c.fillStyle=g;c.fillRect(0,0,S,S);
const glow=(x,y,r,col,a)=>{const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col.replace('A',a));g.addColorStop(1,col.replace('A',0));c.fillStyle=g;c.beginPath();c.arc(x,y,r,0,7);c.fill()};
glow(cx,cy,420,'rgba(185,200,220,A)',0.16);
c.globalCompositeOperation='lighter';
glow(cx-40,cy-30,230,'rgba(61,225,173,A)',0.35);glow(cx+45,cy+10,230,'rgba(217,166,200,A)',0.32);glow(cx,cy+45,220,'rgba(217,138,61,A)',0.28);
c.globalCompositeOperation='source-over';
for(let i=0;i<4;i++){const R=[210,268,326,384][i];c.beginPath();for(let k=0;k<=240;k++){const a=k/240*Math.PI*2;const d=Math.sin(a*2+i)*0.5+Math.sin(a*3-i*1.7)*0.3;const r=R+d*(10-i*2);const x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;k?c.lineTo(x,y):c.moveTo(x,y)}
c.strokeStyle='rgba(255,255,255,'+[0.55,0.3,0.17,0.08][i]+')';c.lineWidth=[5,3.5,2.5,2][i];c.shadowColor='rgba(220,235,240,0.8)';c.shadowBlur=30;c.stroke()}
c.shadowBlur=0;glow(cx,cy,200,'rgba(255,255,255,A)',0.5);
c.shadowColor='#fff';c.shadowBlur=60;c.fillStyle='#fff';c.beginPath();c.arc(cx,cy,26,0,7);c.fill();c.restore();
c.strokeStyle='rgba(255,255,255,0.10)';c.lineWidth=3;rr(101.5,101.5,821,821,185);c.stroke();
</script></body></html>`
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  w.setBackgroundColor('#00000000')
  w.webContents.setZoomFactor(1)
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 600))
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
  fs.writeFileSync(process.argv[process.argv.length - 1], img.resize({ width: 1024, height: 1024 }).toPNG())
  app.quit()
})
