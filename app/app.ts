import { createApp } from 'nativescript-vue'
import { registerNchartsElements } from '@nstudio/ncharts/vue'

import Home from './components/Home.vue'

// Registers <LineChart> and friends as NativeScript-Vue elements. Must run before
// the first render, since the EQ panel uses <LineChart> in its template.
registerNchartsElements()

createApp(Home).start()
