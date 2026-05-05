// Copyright 2026 Xuan Huang (huxpro). All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

const injectedVars = [
  "Card",
  "setTimeout",
  "setInterval",
  "clearInterval",
  "clearTimeout",
  "NativeModules",
  "tt",
  "console",
  "Component",
  "ReactLynx",
  "nativeAppId",
  "Behavior",
  "LynxJSBI",
  "lynx",
  "window",
  "document",
  "frames",
  "self",
  "location",
  "navigator",
  "localStorage",
  "history",
  "Caches",
  "screen",
  "alert",
  "confirm",
  "prompt",
  "fetch",
  "XMLHttpRequest",
  "__WebSocket__",
  "webkit",
  "Reporter",
  "print",
  "global",
  "requestAnimationFrame",
  "cancelAnimationFrame",
];

export function wrapBackgroundRuntime(
  code: string,
  moduleId: string,
  targetSdkVersion: string
): string {
  return `(function(){
'use strict';
var g = (new Function('return this;'))();
function __init_card_bundle__(lynxCoreInject) {
  g.__bundle__holder = undefined;
  var globDynamicComponentEntry = g.globDynamicComponentEntry || '__Card__';
  var tt = lynxCoreInject.tt;
  tt.define(${JSON.stringify(
    moduleId
  )}, function(require, module, exports, ${injectedVars.join(",")}) {
lynx = lynx || {};
lynx.targetSdkVersion = lynx.targetSdkVersion || ${JSON.stringify(
    targetSdkVersion
  )};
var Promise = lynx.Promise;
fetch = fetch || lynx.fetch;
requestAnimationFrame = requestAnimationFrame || lynx.requestAnimationFrame;
cancelAnimationFrame = cancelAnimationFrame || lynx.cancelAnimationFrame;
${code}
  });
  return tt.require(${JSON.stringify(moduleId)});
}
if (g && g.bundleSupportLoadScript) {
  var res = { init: __init_card_bundle__ };
  g.__bundle__holder = res;
  return res;
}
__init_card_bundle__({ "tt": tt });
})()`;
}

export function createAppService(moduleId: string): string {
  return `(function(){'use strict';function n({tt}){tt.define('/app-service.js',function(e,module,_,i,l,u,a,c,s,f,p,d,h,v,g,y,lynx){module.exports=lynx.requireModule(${JSON.stringify(
    moduleId
  )},globDynamicComponentEntry?globDynamicComponentEntry:'__Card__');});return tt.require('/app-service.js');}return{init:n}})()`;
}
