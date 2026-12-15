/** Splits a command line like a shell would (quotes and backslash escapes). */
export function parseCommandLineArgv(input: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: string | null = null
  let has = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        cur += input[++i]
      } else {
        cur += ch
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) {
        out.push(cur)
        cur = ''
        has = false
      }
    } else if (ch === '\\' && i + 1 < input.length) {
      cur += input[++i]
    } else {
      cur += ch
    }
  }
  if (has || cur) {
    out.push(cur)
  }
  return out
}
export default { parseCommandLineArgv }
