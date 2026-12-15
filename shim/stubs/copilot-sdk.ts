/** GitHub Copilot's SDK needs Node; Copilot features are unavailable on Android. */
const unavailable = () => {
  throw new Error('Copilot is not available in the Android app')
}
export class CopilotClient {
  public constructor() {
    unavailable()
  }
}
export class RuntimeConnection {
  public constructor() {
    unavailable()
  }
}
export const approveAll = () => ({ kind: 'approved' })
export const defineTool = unavailable
export class CopilotSession {}
export default {}
