"""Package and inspect a device Release build; no signing or provisioning."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import argparse, hashlib, json, plistlib, subprocess

parser=argparse.ArgumentParser()
parser.add_argument('--app',default='build/ReleaseDerivedData/Build/Products/Release-iphoneos/F1LiveTranslator.app')
parser.add_argument('--output',help='IPA path (default: versioned filename in build/)')
args=parser.parse_args()
app=Path(args.app).resolve()
info=plistlib.loads((app/'Info.plist').read_bytes())
output = Path(args.output) if args.output else Path('build') / f"F1LiveTranslator-{info['CFBundleShortVersionString']}-unsigned.ipa"
output = output.resolve()
assert info['CFBundleIdentifier']=='org.f1livetranslator.reader'
assert info['MinimumOSVersion']=='18.0'
assert sorted(info['UIDeviceFamily'])==[1,2]
assert info['CFBundleSupportedPlatforms']==['iPhoneOS']
assert info.get('UILaunchScreen') is not None
binary=app/info['CFBundleExecutable']
architectures=subprocess.check_output(['lipo','-archs',str(binary)],text=True).strip().split()
assert 'arm64' in architectures and 'x86_64' not in architectures, architectures
assert not (app/'_CodeSignature').exists(), 'Build must disable signing.'
assert not (app/'embedded.mobileprovision').exists(), 'Do not package a provisioning profile.'
signature=subprocess.run(['codesign','-d',str(app)],capture_output=True,text=True)
assert signature.returncode != 0 and 'not signed' in signature.stderr, signature.stderr
assert not list(app.rglob('*.sqlite')), 'Runtime archives must not enter the IPA.'
assert (app/'ReaderCore_ReaderCore.bundle'/'ReaderRuntime.js').is_file()
excluded={'scenario.json','ui-scenario.json','.DS_Store'}
output.parent.mkdir(parents=True,exist_ok=True)
with ZipFile(output,'w',ZIP_DEFLATED,compresslevel=9) as archive:
    for path in sorted(app.rglob('*')):
        if path.is_file() and path.name not in excluded:
            archive.write(path,Path('Payload/F1LiveTranslator.app')/path.relative_to(app))
with ZipFile(output) as archive:
    assert archive.testzip() is None
    names=archive.namelist()
    assert all(n.startswith('Payload/F1LiveTranslator.app/') for n in names)
    assert not any(n.endswith('/ui-scenario.json') or n.endswith('/scenario.json') for n in names)
checksum=hashlib.sha256(output.read_bytes()).hexdigest()
metadata={'file':output.name,'sha256':checksum,'bytes':output.stat().st_size,'bundleIdentifier':info['CFBundleIdentifier'],'version':info['CFBundleShortVersionString'],'buildVersion':info['CFBundleVersion'],'minimumOS':info['MinimumOSVersion'],'architectures':architectures,'deviceFamilies':['iPhone','iPad'],'signed':False,'physicalDeviceTested':False}
output.with_suffix('.sha256').write_text(checksum+'  '+output.name+'\n',encoding='utf-8')
(output.parent/'artifact.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
print(json.dumps(metadata,indent=2))
