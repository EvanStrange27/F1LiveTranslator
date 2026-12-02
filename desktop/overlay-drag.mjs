import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
let native;
function win32(){
  if(!native){const user32=require('koffi').load('user32.dll');native={key:user32.func('short __stdcall GetAsyncKeyState(int vKey)'),metric:user32.func('int __stdcall GetSystemMetrics(int index)'),position:user32.func('int __stdcall SetWindowPos(uintptr_t hwnd, uintptr_t after, int x, int y, int width, int height, unsigned int flags)')};}
  return native;
}

// Chromium consumes the activating mouse-down of a Windows NOACTIVATE window.
// Observe button transitions only while our overlay is visible, and start a
// gesture only inside its header/edges. All coordinates are Electron DIPs.
// The header must use app-region:no-drag: native caption dragging enters a
// modal move loop and can stall this polling loop in a NOACTIVATE window.
export function installOverlayDrag(win,screen,isLocked){
  if(process.platform!=='win32')return;
  const api=win32(),handle=win.getNativeWindowHandle(),hwnd=handle.length===8?handle.readBigUInt64LE():handle.readUInt32LE();let wasDown=false,gesture=null;
  const timer=setInterval(()=>{
      if(win.isDestroyed())return;
      const down=api.key(api.metric(23)?2:1)<0;
      if(!down||isLocked()||!win.isVisible())gesture=null;
      if(down&&!wasDown&&!isLocked()&&win.isVisible()){
        const origin=screen.getCursorScreenPoint(),bounds=win.getBounds(),x=origin.x-bounds.x,y=origin.y-bounds.y;
        if(x>=0&&x<bounds.width&&y>=0&&y<bounds.height){
          const left=x<6,right=x>=bounds.width-6,top=y<6,bottom=y>=bounds.height-6;
          const hit=top?(left?13:right?14:12):bottom?(left?16:right?17:15):left?10:right?11:0;
          const move=!hit&&x<bounds.width-165&&y<39;
          if(move||hit)gesture={origin,bounds,move,hit};
        }
      }
      wasDown=down;if(!gesture)return;
      const {origin,bounds,move,hit}=gesture,point=screen.getCursorScreenPoint(),dx=point.x-origin.x,dy=point.y-origin.y;
      let next={...bounds};
      if(move){next.x+=dx;next.y+=dy;}
      else{
        if([10,13,16].includes(hit)){next.width=Math.max(420,bounds.width-dx);next.x=bounds.x+bounds.width-next.width;}
        if([11,14,17].includes(hit))next.width=Math.max(420,bounds.width+dx);
        if([12,13,14].includes(hit)){next.height=Math.max(150,bounds.height-dy);next.y=bounds.y+bounds.height-next.height;}
        if([15,16,17].includes(hit))next.height=Math.max(150,bounds.height+dy);
      }
      const current=win.getBounds();
      // Moving must not reapply rounded DIP dimensions: at 150% scaling that
      // can grow a window by a physical pixel on every setBounds call.
      if(move){const x=Math.round(next.x),y=Math.round(next.y);if(x!==current.x||y!==current.y){const point=screen.dipToScreenPoint({x,y});api.position(hwnd,0,point.x,point.y,0,0,0x15);/* NOSIZE | NOZORDER | NOACTIVATE */}}
      else{for(const key of Object.keys(next))next[key]=Math.round(next[key]);if(Object.keys(next).some(k=>next[k]!==current[k]))win.setBounds(next,false);}
  },16);
  win.once('closed',()=>clearInterval(timer));
}
