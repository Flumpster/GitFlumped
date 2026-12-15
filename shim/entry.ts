/**
 * Entry point of the Android build. The imports below run strictly in this
 * order: async context, fake Node/Electron environment, the "main process",
 * and finally Desktop's own UI.
 */
import './async_context'
import './boot'
import './main_start'
import '@desktop/ui/index'
