import { createApp } from 'nativescript-vue'
import { registerNchartsElements } from '@nstudio/ncharts/vue'
import { Application, Color, Utils, isAndroid } from '@nativescript/core'

import Home from './components/Home.vue'

// Registers <LineChart> and friends as NativeScript-Vue elements. Must run before
// the first render, since the EQ panel uses <LineChart> in its template.
registerNchartsElements()

if (isAndroid) {
  const applyEdgeToEdge = (activity: androidx.appcompat.app.AppCompatActivity) => {
    Utils.android.enableEdgeToEdge(activity, {
      statusBarLightColor: new Color('#FFFFFF'),
      statusBarDarkColor: new Color('#1F1F1F'),
      navigationBarLightColor: new Color('#FFFFFF'),
      navigationBarDarkColor: new Color('#1F1F1F'),
    })
  }

  Application.android.on(Application.android.activityCreatedEvent, (args) => {
    applyEdgeToEdge(args.activity)
  })
  const currentActivity = Application.android.foregroundActivity || Application.android.startActivity
  if (currentActivity) {
    applyEdgeToEdge(currentActivity)
  }
}

createApp(Home).start()
