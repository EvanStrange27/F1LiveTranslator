"""Generate the checked-in Xcode project with Python's standard library only."""
from pathlib import Path
import hashlib, json, xml.etree.ElementTree as ET

root = Path(__file__).resolve().parent.parent
objects = {}
def uid(name): return hashlib.sha1(name.encode()).hexdigest()[:24].upper()
def add(key_name, isa, **values):
    key = uid(key_name); objects[key] = dict(isa=isa, **values); return key
def config_list(name, common, extra=None):
    configurations = []
    for mode in ['Debug', 'Release']:
        settings = dict(common)
        settings.update((extra or {}).get(mode, {}))
        configurations.append(add(name + mode, 'XCBuildConfiguration', name=mode, buildSettings=settings))
    return add(name + 'list', 'XCConfigurationList', buildConfigurations=configurations, defaultConfigurationIsVisible='0', defaultConfigurationName='Release')

project_id, app_id, test_id = uid('Project'), uid('AppTarget'), uid('UITestTarget')
app_files, app_builds = [], []
for path in sorted((root / 'F1LiveTranslator').glob('*.swift')):
    ref = add('file/' + path.name, 'PBXFileReference', lastKnownFileType='sourcecode.swift', path=path.name, sourceTree='<group>')
    app_files.append(ref); app_builds.append(add('source/' + path.name, 'PBXBuildFile', fileRef=ref))
info_ref = add('Info', 'PBXFileReference', lastKnownFileType='text.plist.xml', path='Info.plist', sourceTree='<group>')
asset_ref = add('Assets', 'PBXFileReference', lastKnownFileType='folder.assetcatalog', path='Assets.xcassets', sourceTree='<group>')
fixture_ref = add('Fixture', 'PBXFileReference', lastKnownFileType='text.json', path='ReaderCore/Tests/Fixtures/ui-scenario.json', sourceTree='<group>')
app_group = add('AppGroup', 'PBXGroup', children=app_files+[info_ref,asset_ref], path='F1LiveTranslator', sourceTree='<group>')
test_ref = add('TestSource', 'PBXFileReference', lastKnownFileType='sourcecode.swift', path='ReaderUITests.swift', sourceTree='<group>')
test_group = add('TestGroup', 'PBXGroup', children=[test_ref], path='F1LiveTranslatorUITests', sourceTree='<group>')
app_product = add('AppProduct', 'PBXFileReference', explicitFileType='wrapper.application', includeInIndex='0', path='F1LiveTranslator.app', sourceTree='BUILT_PRODUCTS_DIR')
test_product = add('TestProduct', 'PBXFileReference', explicitFileType='wrapper.cfbundle', includeInIndex='0', path='F1LiveTranslatorUITests.xctest', sourceTree='BUILT_PRODUCTS_DIR')
products = add('Products', 'PBXGroup', children=[app_product,test_product], name='Products', sourceTree='<group>')
main_group = add('MainGroup', 'PBXGroup', children=[app_group,test_group,fixture_ref,products], sourceTree='<group>')
package = add('CorePackage', 'XCLocalSwiftPackageReference', relativePath='ReaderCore')
dependency = add('CoreProduct', 'XCSwiftPackageProductDependency', package=package, productName='ReaderCore')
core_build = add('CoreBuild', 'PBXBuildFile', productRef=dependency)
app_sources = add('AppSources', 'PBXSourcesBuildPhase', buildActionMask='2147483647', files=app_builds, runOnlyForDeploymentPostprocessing='0')
app_resources = add('AppResources', 'PBXResourcesBuildPhase', buildActionMask='2147483647', files=[add('AssetBuild','PBXBuildFile',fileRef=asset_ref), add('FixtureBuild','PBXBuildFile',fileRef=fixture_ref)], runOnlyForDeploymentPostprocessing='0')
app_frameworks = add('AppFrameworks','PBXFrameworksBuildPhase',buildActionMask='2147483647',files=[core_build],runOnlyForDeploymentPostprocessing='0')
test_sources = add('TestSources','PBXSourcesBuildPhase',buildActionMask='2147483647',files=[add('TestBuild','PBXBuildFile',fileRef=test_ref)],runOnlyForDeploymentPostprocessing='0')
test_frameworks = add('TestFrameworks','PBXFrameworksBuildPhase',buildActionMask='2147483647',files=[],runOnlyForDeploymentPostprocessing='0')
common = {'SDKROOT':'iphoneos','IPHONEOS_DEPLOYMENT_TARGET':'18.0','SWIFT_VERSION':'5.0','CLANG_ENABLE_MODULES':'YES','CLANG_ENABLE_OBJC_ARC':'YES','ENABLE_USER_SCRIPT_SANDBOXING':'YES','GCC_C_LANGUAGE_STANDARD':'gnu17'}
project_configs = config_list('ProjectConfig',common,{'Debug':{'SWIFT_OPTIMIZATION_LEVEL':'-Onone','SWIFT_ACTIVE_COMPILATION_CONDITIONS':'$(inherited) DEBUG','DEBUG_INFORMATION_FORMAT':'dwarf','ONLY_ACTIVE_ARCH':'YES'},'Release':{'SWIFT_OPTIMIZATION_LEVEL':'-O','SWIFT_COMPILATION_MODE':'wholemodule','DEBUG_INFORMATION_FORMAT':'dwarf-with-dsym','VALIDATE_PRODUCT':'YES'}})
app_settings = {'PRODUCT_NAME':'$(TARGET_NAME)','PRODUCT_BUNDLE_IDENTIFIER':'org.f1livetranslator.reader','INFOPLIST_FILE':'F1LiveTranslator/Info.plist','GENERATE_INFOPLIST_FILE':'NO','TARGETED_DEVICE_FAMILY':'1,2','SUPPORTED_PLATFORMS':'iphoneos iphonesimulator','CODE_SIGN_STYLE':'Automatic','CURRENT_PROJECT_VERSION':'2','MARKETING_VERSION':'0.1.1','ASSETCATALOG_COMPILER_APPICON_NAME':'AppIcon','LD_RUNPATH_SEARCH_PATHS':'$(inherited) @executable_path/Frameworks','SUPPORTS_MACCATALYST':'NO'}
app_configs = config_list('AppConfig',app_settings)
test_configs = config_list('TestConfig',{'PRODUCT_NAME':'$(TARGET_NAME)','PRODUCT_BUNDLE_IDENTIFIER':'org.f1livetranslator.reader.uitests','GENERATE_INFOPLIST_FILE':'YES','TARGETED_DEVICE_FAMILY':'1,2','SUPPORTED_PLATFORMS':'iphoneos iphonesimulator','CODE_SIGN_STYLE':'Automatic','TEST_TARGET_NAME':'F1LiveTranslator','LD_RUNPATH_SEARCH_PATHS':'$(inherited) @executable_path/Frameworks @loader_path/Frameworks'})
proxy = add('AppProxy','PBXContainerItemProxy',containerPortal=project_id,proxyType='1',remoteGlobalIDString=app_id,remoteInfo='F1LiveTranslator')
test_dependency = add('AppDependency','PBXTargetDependency',target=app_id,targetProxy=proxy)
add('AppTarget','PBXNativeTarget',name='F1LiveTranslator',buildConfigurationList=app_configs,buildPhases=[app_sources,app_frameworks,app_resources],buildRules=[],dependencies=[],packageProductDependencies=[dependency],productName='F1LiveTranslator',productReference=app_product,productType='com.apple.product-type.application')
add('UITestTarget','PBXNativeTarget',name='F1LiveTranslatorUITests',buildConfigurationList=test_configs,buildPhases=[test_sources,test_frameworks],buildRules=[],dependencies=[test_dependency],productName='F1LiveTranslatorUITests',productReference=test_product,productType='com.apple.product-type.bundle.ui-testing')
add('Project','PBXProject',attributes={'BuildIndependentTargetsInParallel':'YES','LastUpgradeCheck':'1640','TargetAttributes':{app_id:{'CreatedOnToolsVersion':'16.4'},test_id:{'CreatedOnToolsVersion':'16.4','TestTargetID':app_id}}},buildConfigurationList=project_configs,compatibilityVersion='Xcode 14.0',developmentRegion='zh_CN',hasScannedForEncodings='0',knownRegions=['zh_CN','en','Base'],mainGroup=main_group,packageReferences=[package],productRefGroup=products,projectDirPath='',projectRoot='',targets=[app_id,test_id])
def render(value, depth=0):
    tab='\t'*depth
    if isinstance(value,dict): return '{\n'+''.join('\t'*(depth+1)+json.dumps(k)+' = '+render(v,depth+1)+';\n' for k,v in value.items())+tab+'}'
    if isinstance(value,list): return '(\n'+''.join('\t'*(depth+1)+render(v,depth+1)+',\n' for v in value)+tab+')'
    return json.dumps(value,ensure_ascii=False)
project = root/'F1LiveTranslator.xcodeproj'
project.mkdir(exist_ok=True)
(project/'project.pbxproj').write_text('// !$*UTF8*$!\n'+render({'archiveVersion':'1','classes':{},'objectVersion':'56','objects':objects,'rootObject':project_id})+'\n',encoding='utf-8')
scheme=ET.Element('Scheme',LastUpgradeVersion='1640',version='1.7')
def buildable(parent,identifier,name,product):
    return ET.SubElement(parent,'BuildableReference',BuildableIdentifier='primary',BlueprintIdentifier=identifier,BuildableName=product,BlueprintName=name,ReferencedContainer='container:F1LiveTranslator.xcodeproj')
action=ET.SubElement(scheme,'BuildAction',parallelizeBuildables='YES',buildImplicitDependencies='YES')
entries=ET.SubElement(action,'BuildActionEntries')
entry=ET.SubElement(entries,'BuildActionEntry',buildForTesting='YES',buildForRunning='YES',buildForProfiling='YES',buildForArchiving='YES',buildForAnalyzing='YES')
buildable(entry,app_id,'F1LiveTranslator','F1LiveTranslator.app')
testing=ET.SubElement(scheme,'TestAction',buildConfiguration='Debug',selectedDebuggerIdentifier='Xcode.DebuggerFoundation.Debugger.LLDB',selectedLauncherIdentifier='Xcode.IDEFoundation.Launcher.LLDB',shouldUseLaunchSchemeArgsEnv='YES')
testables=ET.SubElement(testing,'Testables'); item=ET.SubElement(testables,'TestableReference',skipped='NO',parallelizable='NO')
buildable(item,test_id,'F1LiveTranslatorUITests','F1LiveTranslatorUITests.xctest')
launch=ET.SubElement(scheme,'LaunchAction',buildConfiguration='Debug',selectedDebuggerIdentifier='Xcode.DebuggerFoundation.Debugger.LLDB',selectedLauncherIdentifier='Xcode.IDEFoundation.Launcher.LLDB',launchStyle='0',useCustomWorkingDirectory='NO',ignoresPersistentStateOnLaunch='NO',debugDocumentVersioning='YES',allowLocationSimulation='YES')
buildable(ET.SubElement(launch,'BuildableProductRunnable',runnableDebuggingMode='0'),app_id,'F1LiveTranslator','F1LiveTranslator.app')
profile=ET.SubElement(scheme,'ProfileAction',buildConfiguration='Release',shouldUseLaunchSchemeArgsEnv='YES',savedToolIdentifier='',useCustomWorkingDirectory='NO',debugDocumentVersioning='YES')
buildable(ET.SubElement(profile,'BuildableProductRunnable',runnableDebuggingMode='0'),app_id,'F1LiveTranslator','F1LiveTranslator.app')
ET.SubElement(scheme,'AnalyzeAction',buildConfiguration='Debug'); ET.SubElement(scheme,'ArchiveAction',buildConfiguration='Release',revealArchiveInOrganizer='YES')
scheme_dir=project/'xcshareddata'/'xcschemes';scheme_dir.mkdir(parents=True,exist_ok=True)
ET.indent(scheme);ET.ElementTree(scheme).write(scheme_dir/'F1LiveTranslator.xcscheme',encoding='UTF-8',xml_declaration=True)
print('Generated F1LiveTranslator.xcodeproj and shared scheme.')
