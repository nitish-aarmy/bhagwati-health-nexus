const path = require('path');
const { resolveAppOutputRoot, resolveAppRuntimeRoot, hasBuiltRuntimeOutput } = require('./electron/runtime-paths.cjs');
const projectRoot = path.join(__dirname, '.');
const resourcesPath = 'C:/BhagwatiHealthNexusApp/resources';
console.log('projectRoot', projectRoot);
console.log('resourcesPath', resourcesPath);
console.log('outputRoot', resolveAppOutputRoot({ appIsPackaged: true, projectRoot, resourcesPath, fsImpl: require('fs') }));
console.log('runtimeRoot', resolveAppRuntimeRoot({ appIsPackaged: true, projectRoot, resourcesPath, fsImpl: require('fs') }));
console.log('hasBuiltRuntimeOutput', hasBuiltRuntimeOutput({ appIsPackaged: true, projectRoot, resourcesPath, fsImpl: require('fs') }));
