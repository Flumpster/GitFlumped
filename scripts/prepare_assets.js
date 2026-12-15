#!/usr/bin/env node
/**
 * Copies the non-JS resources Desktop needs at runtime (static images, gitignore
 * and license templates, emoji) next to the webpack output.
 *
 *   node prepare_assets.js <upstream-dir> <www-dir>
 */
const fs = require('fs')
const path = require('path')

const [upstream, www] = process.argv.slice(2).map(p => path.resolve(p))
const cp = (from, to, opts = {}) =>
  fs.existsSync(from) && fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, ...opts })

// static resources: linux specifics first, then common (without overwriting)
const staticOut = path.join(www, 'static')
fs.rmSync(staticOut, { recursive: true, force: true })
cp(path.join(upstream, 'app/static/linux'), staticOut)
cp(path.join(upstream, 'app/static/common'), staticOut, { force: false })

// the About dialog logo: GitFlumped's own instead of the GitHub Desktop one
const aboutLogo = path.join(__dirname, '..', 'assets', 'about-logo.png')
for (const name of ['windows-logo-64x64@2x.png', 'logo-64x64@2x.png']) {
  cp(aboutLogo, path.join(staticOut, name))
}

// license templates -> available-licenses.json (same as script/build.ts)
const frontMatter = (() => {
  try {
    return require(path.join(upstream, 'node_modules', 'front-matter'))
  } catch {
    return null
  }
})()
const choose = path.join(staticOut, 'choosealicense.com')
const licensesDir = path.join(choose, '_licenses')
const licenses = []
if (frontMatter && fs.existsSync(licensesDir)) {
  for (const file of fs.readdirSync(licensesDir)) {
    const r = frontMatter(fs.readFileSync(path.join(licensesDir, file), 'utf8'))
    const hidden = r.attributes.hidden === undefined || r.attributes.hidden
    if (!hidden) {
      licenses.push({
        name: r.attributes.nickname || r.attributes.title,
        featured: r.attributes.featured || false,
        hidden: false,
        body: `${r.body.trim()}\n`,
      })
    }
  }
  const lic = path.join(choose, 'LICENSE.md')
  if (fs.existsSync(lic)) {
    fs.writeFileSync(
      path.join(staticOut, 'LICENSE.choosealicense.md'),
      `GitHub Desktop uses licensing information provided by choosealicense.com.\n\n------------\n\n${fs.readFileSync(lic, 'utf8')}`
    )
  }
} else {
  console.warn('! choosealicense.com not found: license list will be empty')
}
fs.writeFileSync(path.join(staticOut, 'available-licenses.json'), JSON.stringify(licenses))
fs.rmSync(choose, { recursive: true, force: true })

// emoji
const gemoji = path.join(upstream, 'gemoji')
fs.rmSync(path.join(www, 'emoji'), { recursive: true, force: true })
if (fs.existsSync(path.join(gemoji, 'db/emoji.json'))) {
  cp(path.join(gemoji, 'images/emoji'), path.join(www, 'emoji'))
  fs.rmSync(path.join(www, 'emoji/unicode'), { recursive: true, force: true })
  cp(path.join(gemoji, 'db/emoji.json'), path.join(www, 'emoji.json'))
} else {
  console.warn('! gemoji not found: emoji list will be empty')
  fs.mkdirSync(path.join(www, 'emoji'), { recursive: true })
  fs.writeFileSync(path.join(www, 'emoji.json'), '[]')
}
// Chrome's DevTools screen (from the chii package), used by View, Toggle developer tools.
// Test runners, the other app shells, source maps and the Lighthouse panel are left out.
const devtoolsFrom = path.join(upstream, 'node_modules', 'chii', 'public', 'front_end')
const devtoolsOut = path.join(www, 'devtools')
fs.rmSync(devtoolsOut, { recursive: true, force: true })
if (fs.existsSync(devtoolsFrom)) {
  const skip = new Set([
    'Tests.js', 'legacy_test_runner', 'integration_test_runner.html', 'ndb_app.html', 'node_app.html',
    'js_app.html', 'worker_app.html', 'devtools_app.html', 'inspector.html', 'device_mode_emulation_frame.html',
  ])
  fs.cpSync(devtoolsFrom, devtoolsOut, {
    recursive: true,
    filter: src => {
      const rel = path.relative(devtoolsFrom, src)
      return !skip.has(rel) && !rel.startsWith(path.join('third_party', 'lighthouse')) && !/\.(map|md|ts)$/.test(rel)
    },
  })
  // chii hides the Workspace tab and its Add folder action. Turn them back on, the app connects
  // them to a real folder chooser (shim/devtools_fs.ts).
  const entry = path.join(devtoolsOut, 'entrypoints', 'chii_app', 'chii_app.js')
  let js = fs.readFileSync(entry, 'utf8')
  const patches = [
    [
      /globalThis\.chii\|\|(\w+\.ViewManager\.registerViewExtension\(\{location:"navigator-view",id:"navigator-files")/,
      '$1',
      'Workspace tab',
    ],
    [
      /\w+\.InspectorFrontendHost\.InspectorFrontendHostInstance\.isHostedMode\(\)\|\|(\w+\.ActionRegistration\.registerActionExtension\(\{category:\w+\.ActionRegistration\.ActionCategory\.SOURCES,actionId:"sources\.add-folder-to-workspace")/,
      '$1',
      'Add folder action',
    ],
  ]
  for (const [re, to, what] of patches) {
    if (re.test(js)) {
      js = js.replace(re, to)
    } else {
      console.warn(`! DevTools patch did not apply: ${what}`)
    }
  }
  fs.writeFileSync(entry, js)
} else {
  console.warn('! chii front end not found: developer tools will be empty')
}

console.log('assets ready in', www)

// licenses.json for the "License and Open Source Notices" dialog. Desktop's own build makes it
// with legal-eagle, which we don't run, so this one is made here: the Desktop MIT notice that
// GitFlumped is built from, the libraries the app bundles, and the extra parts GitFlumped ships.
;(() => {
  const version = process.env.APP_VERSION || 'dev'
  const read = p => {
    try {
      return fs.readFileSync(p, 'utf8')
    } catch {
      return ''
    }
  }
  const licenses = {}
  licenses[`desktop@${version}`] = {
    repository: 'https://github.com/desktop/desktop',
    license: 'MIT',
    sourceText: read(path.join(upstream, 'LICENSE')).trim(),
  }
  const appPkg = JSON.parse(read(path.join(upstream, 'app/package.json')) || '{}')
  const names = new Set([...Object.keys(appPkg.dependencies || {}), 'chobitsu', 'chii'])
  for (const name of names) {
    if (/copilot/i.test(name)) {
      continue
    }
    for (const base of ['app/node_modules', 'node_modules']) {
      const dir = path.join(upstream, base, name)
      const pkgText = read(path.join(dir, 'package.json'))
      if (!pkgText) {
        continue
      }
      const pkg = JSON.parse(pkgText)
      let text = ''
      for (const f of fs.readdirSync(dir)) {
        if (/^(licen[sc]e|copying)/i.test(f)) {
          text = read(path.join(dir, f)).trim()
          break
        }
      }
      const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository && pkg.repository.url
      licenses[`${name}@${pkg.version}`] = {
        repository: repo ? repo.replace(/^git\+/, '').replace(/\.git$/, '') : undefined,
        license: typeof pkg.license === 'string' ? pkg.license : undefined,
        sourceText: text || undefined,
      }
      break
    }
  }
  // parts GitFlumped adds
  const extra = {
    'termux-app (terminal screen)': ['https://github.com/termux/termux-app', 'Apache-2.0', read(path.join(__dirname, '..', 'android/native/NOTICE-termux.txt')).trim()],
    'git (from Termux packages)': ['https://github.com/termux/termux-packages', 'GPL-2.0-only'],
    'bash (from Termux packages)': ['https://github.com/termux/termux-packages', 'GPL-3.0-or-later'],
    'coreutils (from Termux packages)': ['https://github.com/termux/termux-packages', 'GPL-3.0-or-later'],
    'openssh (from Termux packages)': ['https://github.com/termux/termux-packages', 'BSD-2-Clause'],
    'dash (from Termux packages)': ['https://github.com/termux/termux-packages', 'BSD-3-Clause'],
  }
  for (const [name, [repository, license, sourceText]] of Object.entries(extra)) {
    licenses[name] = { repository, license, sourceText: sourceText || undefined }
  }
  fs.writeFileSync(path.join(staticOut, 'licenses.json'), JSON.stringify(licenses))
})()
