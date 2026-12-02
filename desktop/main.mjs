import {app,BrowserWindow,ipcMain,Tray,Menu,nativeImage,safeStorage,dialog,shell,screen,globalShortcut,clipboard} from 'electron';
import {join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {mkdir,readFile,writeFile,copyFile,access,cp} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {AppService} from './service.mjs';
import {installOverlayDrag} from './overlay-drag.mjs';
import {atomicJSON,cleanError} from '../core/files.mjs';
import {translate} from '../server/translate.mjs';
import {subtitleStyle} from '../core/subtitle-style.mjs';
import {DRIVER_CATALOG} from '../core/drivers.mjs';
import manifest from '../package.json' with {type:'json'};
const root=dirname(dirname(fileURLToPath(import.meta.url))),run=promisify(execFile);
if(process.env.VLT_DATA_DIR)app.setPath('userData',process.env.VLT_DATA_DIR);
else app.setPath('userData',join(app.getPath('appData'),existsSync(join(app.getPath('appData'),'VideoLiveTrans','archive.sqlite'))?'VideoLiveTrans':'F1LiveTranslator'));
app.setAppUserModelId('org.f1livetranslator.desktop');
let mainWindow,overlayWindow,unlockWindow,tray,service,quitting=false,locked=false,broadcastTimer,extensionFolder;
if(!app.requestSingleInstanceLock()){app.quit();}else{
app.on('second-instance',()=>{mainWindow?.show();mainWindow?.focus();});
app.on('window-all-closed',()=>{});
app.on('before-quit',event=>{if(quitting)return;event.preventDefault();quitting=true;clearInterval(broadcastTimer);globalShortcut.unregisterAll();const force=setTimeout(()=>app.exit(0),8000);void service?.shutdown().finally(()=>{clearTimeout(force);app.exit(0);});});
app.whenReady().then(async()=>{
try{
  const folder=app.getPath('userData');await mkdir(folder,{recursive:true});
  const protect=async text=>{if(!(await safeStorage.isAsyncEncryptionAvailable()))throw new Error('系统安全存储暂不可用');return safeStorage.encryptStringAsync(text);};
  const unprotect=async data=>(await safeStorage.decryptStringAsync(data)).result;
  service=new AppService({folder,syncFolder:await detectCloud(),protect,unprotect,openURL:url=>shell.openExternal(url)});
  await service.init();
  if(!service.vault.status().hasKey&&!app.isPackaged){try{const raw=await readFile(join(root,'api-key.txt'),'utf8');const key=raw.match(/sk-[A-Za-z0-9_-]+/)?.[0];if(key)await service.vault.setKey(key);}catch{}}
  extensionFolder=app.isPackaged?join(folder,'browser-extension'):join(root,'extension');
  if(app.isPackaged){await mkdir(extensionFolder,{recursive:true});for(const name of ['manifest.json','background.js','content-bridge.js','subtitle-source.js','prefetch-reader.js','page-adapter.js'])await copyFile(join(process.resourcesPath,'extension',name),join(extensionFolder,name));}
  await atomicJSON(join(extensionFolder,'connection.json'),{baseUrl:'http://127.0.0.1:8765',token:service.token});
  const pixels=Buffer.alloc(32*32*4);for(let y=0;y<32;y++)for(let x=0;x<32;x++){const i=(y*32+x)*4,red=(x>3&&x<13&&y>5&&y<27)||(x>12&&x<28&&y>5&&y<12)||(x>12&&x<24&&y>16&&y<22);pixels[i]=red?65:22;pixels[i+1]=red?68:21;pixels[i+2]=red?245:24;pixels[i+3]=255;}const icon=nativeImage.createFromBitmap(pixels,{width:32,height:32});
  mainWindow=new BrowserWindow({width:1200,height:820,minWidth:880,minHeight:620,title:'F1LiveTranslator',backgroundColor:'#101216',icon,autoHideMenuBar:true,show:false,webPreferences:preferences()});
  secure(mainWindow);mainWindow.on('close',e=>{if(!quitting){e.preventDefault();mainWindow.hide();}});mainWindow.once('ready-to-show',()=>mainWindow.show());
  mainWindow.on('focus',()=>void service.syncNow().catch(()=>{}));
  await mainWindow.loadFile(join(root,'ui-build','index.html'));
  tray=new Tray(icon);tray.setToolTip('F1LiveTranslator · F1 TV 双语字幕');tray.setContextMenu(Menu.buildFromTemplate([{label:'打开 F1LiveTranslator',click:()=>mainWindow.show()},{label:'显示双语悬浮窗',click:()=>void showOverlay()},{label:'解除鼠标穿透',click:()=>setLocked(false)},{type:'separator'},{label:'退出',click:()=>app.quit()}]));tray.on('double-click',()=>mainWindow.show());
  globalShortcut.register('CommandOrControl+Alt+U',()=>{setLocked(false);overlayWindow?.showInactive();});
  screen.on('display-removed',()=>{if(overlayWindow)overlayWindow.setBounds(validBounds(overlayWindow.getBounds()));});
  ipcMain.handle('vlt:action',async(event,name,payload)=>{
    if(![mainWindow?.webContents,overlayWindow?.webContents,unlockWindow?.webContents].includes(event.sender)||event.senderFrame!==event.sender.mainFrame)return {ok:false,error:'无效界面请求'};
    if(event.sender===unlockWindow?.webContents&&!['snapshot','flag'].includes(name)&&!(name==='overlayLock'&&payload?.locked===false))return {ok:false,error:'无效解锁请求'};
    try{return {ok:true,value:await action(name,payload||{})};}catch(error){return {ok:false,error:cleanError(error)};}
  });
  broadcastTimer=setInterval(()=>{const state={...service.snapshot(),locked,extensionFolder};for(const win of [mainWindow,overlayWindow,unlockWindow])if(win&&!win.isDestroyed())win.webContents.send('vlt:state',state);},500);
  service.on('caption',state=>{for(const win of [mainWindow,overlayWindow,unlockWindow])if(win&&!win.isDestroyed())win.webContents.send('vlt:caption',state);});
}catch(error){console.error(cleanError(error));dialog.showErrorBox('F1LiveTranslator 启动失败',error.code==='EADDRINUSE'?'本机 8765 端口已被占用，请关闭旧字幕测试服务后重试。':cleanError(error));quitting=true;app.quit();}
});
}
function preferences(){return {preload:join(root,'desktop','preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false};}
function secure(win){win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith(pathToFileURL(join(root,'ui-build')).href))e.preventDefault();});win.webContents.session.setPermissionRequestHandler((_,__,cb)=>cb(false));}
function validBounds(saved){const display=screen.getDisplayMatching(saved||{x:0,y:0,width:720,height:220}).workArea;const width=Math.min(Math.max(saved?.width||760,420),display.width),height=Math.min(Math.max(saved?.height||240,150),display.height);return {width,height,x:Math.round(Math.min(Math.max(saved?.x??display.x+(display.width-width)/2,display.x),display.x+display.width-width)),y:Math.round(Math.min(Math.max(saved?.y??display.y+display.height-height-70,display.y),display.y+display.height-height))};}
async function showOverlay(){
  if(overlayWindow&&!overlayWindow.isDestroyed()){overlayWindow.showInactive();await service.setOverlay(true);return;}
  overlayWindow=new BrowserWindow({...validBounds(service.archive.setting('overlayBounds',null)),title:'F1LiveTranslator · 字幕',frame:false,transparent:true,resizable:true,minWidth:420,minHeight:150,alwaysOnTop:true,skipTaskbar:true,focusable:false,show:false,hasShadow:false,webPreferences:preferences()});
  secure(overlayWindow);overlayWindow.setAlwaysOnTop(true,'screen-saver');
  installOverlayDrag(overlayWindow,screen,()=>locked);
  overlayWindow.on('page-title-updated',event=>event.preventDefault());
  const saveBounds=()=>{service.archive.setSetting('overlayBounds',overlayWindow.getBounds());positionUnlock();};overlayWindow.on('moved',saveBounds);overlayWindow.on('resized',saveBounds);
  overlayWindow.on('closed',()=>{overlayWindow=null;locked=false;unlockWindow?.close();unlockWindow=null;void service.setOverlay(false);});
  await overlayWindow.loadFile(join(root,'ui-build','index.html'),{hash:'overlay'});overlayWindow.showInactive();await service.setOverlay(true);
}
function positionUnlock(){if(!overlayWindow||!unlockWindow)return;const b=overlayWindow.getBounds();unlockWindow.setBounds({x:b.x+b.width-154,y:b.y+7,width:112,height:40});}
async function setLocked(value){
  locked=!!value&&!!overlayWindow;overlayWindow?.setIgnoreMouseEvents(locked,{forward:true});overlayWindow?.setResizable(!locked);
  if(!locked){unlockWindow?.hide();return;}
  if(!unlockWindow){unlockWindow=new BrowserWindow({width:112,height:40,minWidth:1,minHeight:1,title:'F1LiveTranslator · 解锁与标记',frame:false,transparent:true,resizable:false,focusable:false,alwaysOnTop:true,skipTaskbar:true,show:false,hasShadow:false,webPreferences:preferences()});secure(unlockWindow);unlockWindow.setAlwaysOnTop(true,'screen-saver');unlockWindow.on('page-title-updated',e=>e.preventDefault());await unlockWindow.loadFile(join(root,'ui-build','index.html'),{hash:'unlock'});}
  if(locked&&overlayWindow){positionUnlock();unlockWindow.showInactive();}
}
async function detectCloud(){
  if(process.env.VLT_SYNC_DIR)return process.env.VLT_SYNC_DIR;
  const archiveFolder=path=>join(path,existsSync(join(path,'VideoLiveTrans'))?'VideoLiveTrans':'F1LiveTranslator');
  if(process.platform==='win32')try{const script="$r='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\SyncRootManager'; Get-ChildItem -LiteralPath $r | Where-Object { $_.PSChildName -like '*iCloud*' } | ForEach-Object { $u=Join-Path $_.PSPath 'UserSyncRoots'; if (Test-Path -LiteralPath $u) { (Get-ItemProperty -LiteralPath $u).PSObject.Properties | Where-Object { $_.Name -like 'S-1-*' } | ForEach-Object { $_.Value } } }";const {stdout}=await run('powershell.exe',['-NoProfile','-Command',script],{windowsHide:true,timeout:5000});for(const path of stdout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)){try{await access(path);return archiveFolder(path);}catch{}}}catch{}
  const defaultRoot=join(homedir(),'iCloudDrive');
  try{await access(defaultRoot);return archiveFolder(defaultRoot);}catch{}
  return '';
}
async function action(name,p){
  switch(name){
    case 'snapshot':return {...service.snapshot(),locked,extensionFolder};
    case 'openRelease':return shell.openExternal(manifest.homepage+'/releases/latest');
    case 'start':return service.start(p.tabKey);
    case 'stop':return service.stop();
    case 'resume':return service.resume(p.mediaId,p.progressId);
    case 'flag':return service.addFlag();
    case 'flags':return service.annotations.flags(p.mediaId);
    case 'deleteFlag':return service.deleteFlag(p.mediaId,p.flagId);
    case 'seekFlag':return service.seekFlag(p.mediaId,p.flagId);
    case 'mediaProfile':return service.setProfile(p.mediaId,p.profile);
    case 'driverCatalog':return DRIVER_CATALOG;
    case 'openDriverSource':{const url=new URL(p.url);if(url.origin!=='https://www.formula1.com'||!/^\/en\/(results\/|teams$)/.test(url.pathname))throw new Error('资料链接无效');return shell.openExternal(url.href);}
    case 'model':return service.setModel(p.model);
    case 'serviceTier':return service.setServiceTier(p.tier);
    case 'reasoningEffort':return service.setReasoningEffort(p.effort);
    case 'saveProvider':return service.saveProvider(p);
    case 'selectProvider':return service.selectProvider(p.id);
    case 'deleteProvider':return service.deleteProvider(p.id);
    case 'saveKey':await service.vault.setKey(p.key);service.apiBlocked=false;service.error='';return;
    case 'testKey':{const result=await translate({apiKey:service.vault.getKey(),input:{text:'Box, box. We need to cover the undercut.',previous:[]},model:service.openaiModel,reasoningEffort:service.reasoningEffort,serviceTier:service.serviceTier,signal:new AbortController().signal,onDelta:()=>{}});return {text:result.text,completeMs:result.completeMs,estimatedUsd:result.estimatedUsd};}
    case 'vaultCreate':if(p.passphrase!==p.confirm)throw new Error('两次同步口令不一致');return service.vault.create(p.passphrase);
    case 'vaultUnlock':return service.vault.unlock(p.passphrase,p.vaultId);
    case 'vaultResolve':return service.vault.resolve(p.id);
    case 'vaultForget':return service.vault.forget();
    case 'selectFolder':{
      if(service.active)throw new Error('请先停止记录，再更换同步文件夹');
      const result=await dialog.showOpenDialog(mainWindow,{title:'选择 F1LiveTranslator 同步文件夹',properties:['openDirectory','createDirectory']});if(result.canceled)return;
      const next=result.filePaths[0],previous=service.sync.folder;if(next===previous)return;
      await service.publish();
      if(service.vault.meta&&previous)await cp(join(previous,'secrets',service.vault.meta.vaultId),join(next,'secrets',service.vault.meta.vaultId),{recursive:true,force:false,errorOnExist:false});
      service.sync.folder=next;service.sync.seen.clear();service.archive.setSetting('syncFolder',next);service.archive.db.exec('UPDATE events SET exported=0');service.subtitles.republishAll();service.annotations.republishAll();service.vault.syncFolder=next;await service.syncNow();return;
    }
    case 'openFolder':{const folder=p.kind==='extension'?extensionFolder:service.sync.folder;if(!folder)throw new Error('尚未配置同步文件夹');await mkdir(folder,{recursive:true});return shell.openPath(folder);}
    case 'copyExtensionPath':clipboard.writeText(extensionFolder);return;
    case 'sync':return service.syncNow();
    case 'retry':return service.retry();
    case 'transcript':return service.transcript(p.mediaId,String(p.query||''));
    case 'rename':service.archive.emit('rename',p.mediaId,{title:String(p.title||'').trim()});return service.publish();
    case 'export':{const text=service.export(p.mediaId,p.format),ext=p.format.startsWith('srt')?'srt':p.format;const result=await dialog.showSaveDialog(mainWindow,{title:'导出比赛记录',defaultPath:join(app.getPath('documents'),`F1-${p.mediaId}-${p.format}.${ext}`),filters:[{name:ext.toUpperCase(),extensions:[ext]}]});if(!result.canceled){await writeFile(result.filePath,text,'utf8');return {path:result.filePath};}return null;}
    case 'overlay':return showOverlay();
    case 'overlayClose':overlayWindow?.close();return;
    case 'overlayLock':return setLocked(p.locked);
    case 'overlayStyle':service.style=subtitleStyle({...service.style,...p});service.archive.setSetting('overlayStyle',service.style);return;
    case 'showMain':mainWindow.show();mainWindow.focus();return;
    case 'testPlayer':if(app.isPackaged)throw new Error('仅开发版本支持验收控制');return service.bridge.command(p.tabKey,'testPlayer',p,15000);
    case 'testDisconnectBrowser':if(app.isPackaged)throw new Error('仅开发版本支持验收控制');for(const client of service.bridge.clients.values())client.ws.close();return;
    case 'testTranslationFailure':if(app.isPackaged)throw new Error('仅开发版本支持验收控制');service.translate=p.enabled?async()=>{throw new Error('Acceptance: temporary API network failure');}:translate;if(!p.enabled)service.retry();return;
    case 'benchmarkTranslation':{
      if(app.isPackaged||service.active)throw new Error('仅在开发版停止记录后允许基准测试');
      const startedAt=Date.now(),result=await translate({apiKey:service.vault.getKey(),input:p.input,model:'gpt-6-luna',serviceTier:p.tier,signal:new AbortController().signal,onDelta:()=>{}});
      const segment=result.blocks?.[0]||result.segments?.[0]||result,en=p.input.cues?.[0]?.en||p.input.text;
      service.current={id:p.id,en,zh:segment.text,runs:segment.runs||[],status:'complete',startMs:0};service.displayedEn={cueId:p.id,text:en,startMs:0,generation:service.generation};service.displayedZh={cueId:p.id,text:segment.text,runs:segment.runs||[],startMs:0,generation:service.generation};service.notifyCaption();
      return {id:p.id,startedAt,...result};
    }
    case 'benchmarkCaption':{
      if(app.isPackaged||service.active)throw new Error('仅在开发版停止记录后允许基准测试');
      service.current={id:p.id,en:p.en,zh:p.text,runs:p.runs||[],status:'complete',startMs:0};service.displayedEn={cueId:p.id,text:p.en,startMs:0,generation:service.generation};service.displayedZh={cueId:p.id,text:p.text,runs:p.runs||[],startMs:0,generation:service.generation};service.notifyCaption();return;
    }
    case 'inspect':if(app.isPackaged)throw new Error('仅开发版本支持诊断');if(Number.isSafeInteger(p.seekMs)){
      const tab=service.bridge.tabs.get(p.tabKey);if(!tab)throw new Error('目标标签页已断开');return service.bridge.command(p.tabKey,'resume',{contentId:tab.contentId,positionMs:p.seekMs},55000);
    }return service.bridge.command(p.tabKey,'inspect');
    case 'quit':app.quit();return;
    default:throw new Error('不支持的操作');
  }
}
