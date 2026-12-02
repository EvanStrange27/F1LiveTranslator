const {contextBridge,ipcRenderer}=require('electron');
const allowed=new Set(['snapshot','openRelease','start','stop','resume','flag','flags','deleteFlag','seekFlag','mediaProfile','driverCatalog','openDriverSource','model','serviceTier','reasoningEffort','saveProvider','selectProvider','deleteProvider','saveKey','testKey','vaultCreate','vaultUnlock','vaultResolve','vaultForget','selectFolder','openFolder','copyExtensionPath','sync','retry','transcript','rename','export','overlay','overlayClose','overlayLock','overlayStyle','showMain','inspect','testPlayer','testTranslationFailure','testDisconnectBrowser','benchmarkTranslation','benchmarkCaption','quit']);
contextBridge.exposeInMainWorld('vlt',{
  invoke:(name,payload={})=>{if(!allowed.has(name))return Promise.reject(new Error('Unknown action'));return ipcRenderer.invoke('vlt:action',name,payload).then(r=>{if(!r.ok)throw new Error(r.error);return r.value;});},
  subscribe:callback=>{const handler=(_,value)=>callback(value);ipcRenderer.on('vlt:state',handler);return()=>ipcRenderer.removeListener('vlt:state',handler);},
  subscribeCaption:callback=>{const handler=(_,value)=>callback(value);ipcRenderer.on('vlt:caption',handler);return()=>ipcRenderer.removeListener('vlt:caption',handler);}
});
