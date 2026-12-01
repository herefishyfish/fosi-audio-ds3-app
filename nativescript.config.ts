import { NativeScriptConfig } from '@nativescript/core';
import type {} from '@nstudio/nativescript-compiler/config';

export default {
  id: 'org.nativescript.fosiaudio',
  appPath: 'app',
  appResourcesPath: 'App_Resources',
  android: {
    v8Flags: '--expose_gc',
    markingMode: 'none',
    release: {
      pluginReplacements: {
        '@nativescript/localize': './app/compat/localize-release.ts',
        '@nstudio/ncharts': './app/compat/ncharts-release.ts',
      },
    },
  }
} as NativeScriptConfig;