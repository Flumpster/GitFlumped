import { Buffer, SlowBuffer, INSPECT_MAX_BYTES, kMaxLength } from 'buffer-pkg'
export { Buffer, SlowBuffer, INSPECT_MAX_BYTES, kMaxLength }
export const kStringMaxLength = 536870888
export const constants = { MAX_LENGTH: kMaxLength, MAX_STRING_LENGTH: kStringMaxLength }
export default { Buffer, kMaxLength, kStringMaxLength, constants }
