/**
 * Tiny source patcher for the few places where Desktop's own code branches on
 * the operating system in a way that doesn't suit Android. Each edit is an
 * exact text replacement; if upstream changes and the text is gone we warn
 * loudly instead of silently producing a different app.
 */
const patches = [
  {
    file: 'app/src/ui/app.tsx',
    edits: [
      // Desktop's own updater doesn't exist on Android: updates come from this project's releases, in the app.
      [
        /if \(__LINUX__ \|\| __RELEASE_CHANNEL__ === 'development'\) \{\s+return\s+\}/,
        "(window as any).__flumpCheckUpdates?.(inBackground)\n    return",
        'check for updates',
      ],
      // Repository > New release on GitHub opens the new release page of the current repository.
      [
        /(case 'view-repository-on-github':\s+return this\.viewRepositoryOnGitHub\(\))/,
        `$1
      case 'view-releases-on-github': {
        const url = this.getCurrentRepositoryGitHubURL()
        if (url) {
          this.props.dispatcher.openInBrowser(\`\${url}/releases/new\`)
        }
        return
      }`,
        'releases menu item',
      ],
      // Repository > Open in built-in editor opens the current repository in the built-in editor.
      [
        /(case 'open-external-editor':)/,
        `case 'open-in-built-in-editor': {
        const repository = this.getRepository()
        if (repository) {
          ;(window as any).__flumpOpenEditor?.(repository.path)
        }
        return
      }
      $1`,
        'built-in editor menu item',
      ],
      // Open with… on a file goes straight to Android's own app chooser (see __flumpOpenWith in electron.ts)
      [
        /onOpenWithEditor=\{this\.openRepositoryInSelectedEditor\}/,
        `forFile={(popup as any).path !== undefined}
            onOpenWithEditor={
              (popup as any).path !== undefined
                ? (e: string | null, c: any) =>
                    this.props.dispatcher.openInSelectedExternalEditor((popup as any).path, e, c)
                : this.openRepositoryInSelectedEditor
            }`,
        'open with dialog for a file',
      ],
      // Desktop only draws its own menu bar on Windows (Linux/macOS use the
      // native menu). Android has no native menu bar, so draw it everywhere.
      [
        /\/\/ We only render the app menu bar on Windows\s+if \(!__WIN32__\) \{\s+return null\s+\}/,
        '',
        'in-app menu bar',
      ],
      [
        /\/\/ As Linux still uses the classic Electron menu[^\n]*\n[^\n]*\n\s+if \(__LINUX__\) \{\s+return null\s+\}/,
        '',
        'title bar on Linux',
      ],
    ],
  },
  {
    file: 'app/src/lib/shells/linux.ts',
    edits: [
      // There is no desktop terminal on Android: the one shell on offer hands over to Termux.
      [/Gnome = 'GNOME Terminal'/, "Gnome = 'Terminal'", 'shell name'],
      [
        /return getPathIfAvailable\('\/usr\/bin\/gnome-terminal'\)/,
        "return Promise.resolve('android-terminal')",
        'shell path',
      ],
    ],
  },
  {
    file: 'app/src/lib/get-account-for-repository.ts',
    edits: [
      // GitFlumped has no Copilot features: no account is ever treated as having them.
      [
        /export function getAccountForCopilot\(\s*accounts: ReadonlyArray<Account>,\s*repository: Repository\s*\): Account \| undefined \{/,
        'export function getAccountForCopilot(\n  accounts: ReadonlyArray<Account>,\n  repository: Repository\n): Account | undefined {\n  return undefined',
        'no copilot account',
      ],
    ],
  },
  {
    file: 'app/src/lib/stores/app-store.ts',
    edits: [
      // The icon's shortcuts follow the repository you are in and the last few before it.
      [
        /(this\.notificationsStore\.setRecentRepositories\(\s*this\.repositories\.filter\(r => this\.recentRepositories\.includes\(r\.id\)\)\s*\)\n)(\s*this\.emitUpdate\(\))/,
        '$1;(window as any).__flumpRecent?.(this.repositories, this.recentRepositories, currentRepositoryId)\n$2',
        'icon shortcuts follow recent repositories',
      ],
      // A custom editor or shell left over from before is ignored: Android can't run programs by path.
      [/if \(useCustomShell && customShell\) \{/, 'if (false && customShell) {', 'ignore saved custom shell'],
      [/if \(useCustomEditor && customEditor\) \{/, 'if (false && customEditor) {', 'ignore saved custom editor'],
      [/selectedShell: useCustomShell \? null : selectedShell,/, 'selectedShell,', 'menu label shell'],
      [/selectedExternalEditor: useCustomEditor \? null : selectedExternalEditor,/, 'selectedExternalEditor,', 'menu label editor'],
      // No Copilot accounts means the models and quota are never fetched (that fetch only logged warnings).
      [
        /private getCopilotSettingsAccounts\(\): ReadonlyArray<Account> \{/,
        'private getCopilotSettingsAccounts(): ReadonlyArray<Account> {\n    return []',
        'no copilot settings accounts',
      ],
    ],
  },
  {
    file: 'app/src/ui/changes/commit-message.tsx',
    edits: [
      [/private get isCopilotButtonEnabled\(\) \{/, 'private get isCopilotButtonEnabled() {\n    return false', 'no copilot button'],
    ],
  },
  {
    file: 'app/src/ui/preferences/integrations.tsx',
    edits: [
      [/\{this\.renderCopilotApp\(\)\}/, '', 'no copilot app setting'],
      // Android has no programs to point a path at, so there is no custom editor or custom shell.
      [
        /<option key=\{CustomIntegrationValue\} value=\{CustomIntegrationValue\}>\s*\{__DARWIN__ \? 'Configure Custom Editor…' : 'Configure custom editor…'\}\s*<\/option>/,
        '',
        'no custom editor option',
      ],
      [
        /<option key=\{CustomIntegrationValue\} value=\{CustomIntegrationValue\}>\s*\{__DARWIN__ \? 'Configure Custom Shell…' : 'Configure custom shell…'\}\s*<\/option>/,
        '',
        'no custom shell option',
      ],
      [/useCustomEditor: this\.props\.useCustomEditor,/, 'useCustomEditor: false,', 'custom editor off (state)'],
      [/useCustomShell: this\.props\.useCustomShell,/, 'useCustomShell: false,', 'custom shell off (state)'],
      [/useCustomEditor: nextProps\.useCustomEditor,/, 'useCustomEditor: false,', 'custom editor off (props)'],
      [/useCustomShell: nextProps\.useCustomShell,/, 'useCustomShell: false,', 'custom shell off (props)'],
    ],
  },
  {
    file: 'app/src/ui/open-with-external-editor/open-with-external-editor.tsx',
    edits: [
      [
        /<option key=\{CustomIntegrationValue\} value=\{CustomIntegrationValue\}>\s*\{__DARWIN__ \? 'Configure Custom Editor…' : 'Configure custom editor…'\}\s*<\/option>/,
        '',
        'no custom editor option in open with',
      ],
      // Open with… on a repository never offers "other app" (Android can't hand a folder to another app), on a file it does
      [
        /const editors = await getAvailableEditors\(\)\n(\s+)const availableEditors = editors\.map\(e => e\.editor\)/,
        "const editors = (await getAvailableEditors()).filter(e => e.path !== 'android-open' || (this.props as any).forFile)\n$1const availableEditors = editors.map(e => e.editor)",
        'other app in open with only for files',
      ],
    ],
  },
  {
    file: 'app/src/lib/progress/lfs.ts',
    edits: [[/'GitHubDesktop-lfs-progress'/, "'GitFlumped-lfs-progress'", 'lfs progress file name']],
  },
  {
    file: 'app/src/lib/is-git-on-path.ts',
    edits: [
      // Git is bundled with the app, so there is nothing to install: open the terminal straight away.
      [/__DARWIN__ \|\| \(await findGitOnPath\(\)\) !== undefined/, 'true', 'git is always available'],
    ],
  },
  {
    file: 'app/src/lib/stats/stats-store.ts',
    edits: [
      // GitFlumped never sends usage stats to GitHub: nothing is collected and nothing is posted.
      [/this\.optOut = storedValue \|\| false/, 'this.optOut = true', 'usage stats off'],
      [
        /private readonly post = defaultPostImplementation/,
        "private readonly post = (_body: StatsPayload) => Promise.resolve(new Response('{}', { status: 200 }))",
        'usage stats never posted',
      ],
    ],
  },
  {
    file: 'app/src/ui/preferences/advanced.tsx',
    edits: [
      // No usage stats in this app, and there is no Git Credential Manager program on Android.
      [
        /<div className="advanced-section">\s*<h2>Usage<\/h2>[\s\S]*?onChange=\{this\.onReportingOptOutChanged\}\s*\/>\s*<\/div>/,
        '',
        'no usage setting',
      ],
      [
        /<div className="advanced-section">\s*<Checkbox\s*label=\{'Use Git Credential Manager'\}[\s\S]*?experimental and subject to change\.\s*<\/p>\s*<\/div>\s*<\/div>/,
        '',
        'no credential manager setting',
      ],
      [/<h2>Network and credentials<\/h2>\s*\{this\.renderSSHSettings\(\)\}/, '', 'no empty network heading'],
    ],
  },
  {
    file: 'app/src/ui/lib/context-menu.ts',
    edits: [
      // "Open with default program" opens the file in the built-in editor on Android.
      [/'Open with default program'/, "'Open in Editor'", 'open in editor label'],
      [/'Open with Default Program'/, "'Open in Editor'", 'open in editor label (mac)'],
    ],
  },
  {
    file: 'app/src/lib/stores/git-store.ts',
    edits: [
      // A new tag only showed up after tapping somewhere else: the commits carrying the tag are stored
      // after the last screen update, and nothing told the screen to draw again.
      [/this\.storeCommits\(commitsToStore\)\n(\s+)\}/, 'this.storeCommits(commitsToStore)\n    this.emitUpdate()\n$1}', 'redraw after tags change'],
    ],
  },
  {
    file: 'app/src/ui/changes/filter-changes-list.tsx',
    edits: [
      // Open with… for a file, after Open in Editor and Open in <editor>
      [
        /(label: OpenWithDefaultProgramLabel,\s+action: \(\) => this\.props\.onOpenItem\(path\),\s+enabled: enabled && canOpenWithDefaultProgram,\s+\})/g,
        `$1,
      {
        label: 'Open with…',
        action: () => (window as any).__flumpOpenWith?.(Path.join(this.props.repository.path, file.path)),
        enabled,
      }`,
        'open with (changes)',
      ],
    ],
  },
  {
    file: 'app/src/ui/history/selected-commits.tsx',
    edits: [
      [
        /(label: OpenWithDefaultProgramLabel,\s+action: \(\) => this\.onOpenItem\(file\.path\),\s+enabled: canOpenWithDefaultProgram && fileExistsOnDisk,\s+\},)/,
        `$1
      {
        label: 'Open with…',
        action: () => (window as any).__flumpOpenWith?.(fullPath),
        enabled: fileExistsOnDisk,
      },`,
        'open with (history)',
      ],
    ],
  },
  {
    file: 'app/src/ui/open-pull-request/pull-request-files-changed.tsx',
    edits: [
      [
        /(label: OpenWithDefaultProgramLabel,\s+action: \(\) => this\.onOpenFile\(file\.path\),\s+enabled: canOpenWithDefaultProgram && fileExistsOnDisk,\s+\},)/,
        `$1
      {
        label: 'Open with…',
        action: () => (window as any).__flumpOpenWith?.(fullPath),
        enabled: fileExistsOnDisk,
      },`,
        'open with (pull request)',
      ],
    ],
  },
  {
    file: 'app/src/ui/about/about.tsx',
    edits: [
      // A direct link to this app's repository on the About page, just under the Check for Updates button
      // (the Terms and License lines stay where Desktop puts them).
      [
        /(<div className="terms-and-license-container">)/,
        `<p className="no-padding flump-repo-link">
              <LinkButton uri={'https://github.com/' + __ANDROID_REPO__}>
                GitFlumped on GitHub
              </LinkButton>
            </p>
            $1`,
        'about repository link',
      ],
    ],
  },
  {
    file: 'app/src/ui/resizable/resizable.tsx',
    edits: [
      // Expand/Contract active resizable moved 5px per press, which is far too slow on a tablet.
      [/width - 5 : width \+ 5/, 'width - 40 : width + 40', 'bigger resize steps'],
    ],
  },
  {
    file: 'app/src/ui/history/commit-list.tsx',
    edits: [
      // Reordering from the menu needs the arrow keys and Enter, which a touch screen doesn't have:
      // the hint gets buttons that send those same keys to the list.
      [
        /(Press <KeyboardShortcut darwinKeys=\{\['⏎'\]\} keys=\{\['⏎'\]\} \/> to confirm\.\s*<\/p>)/,
        `$1
        <div className="flump-reorder-buttons">
          {[
            ['↑ Up', 'ArrowUp'],
            ['↓ Down', 'ArrowDown'],
            ['Confirm', 'Enter'],
            ['Cancel', 'Escape'],
          ].map(([label, key]) => (
            <button
              key={key}
              type="button"
              tabIndex={-1}
              className={key === 'Enter' ? 'ghd-android-btn primary' : 'ghd-android-btn'}
              onPointerDown={e => e.preventDefault()}
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                const list = document.querySelector('#commit-list [role="listbox"]') as HTMLElement | null
                list?.focus({ preventScroll: true })
                list?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
              }}
            >
              {label}
            </button>
          ))}
        </div>`,
        'touch buttons for reordering',
      ],
    ],
  },
  {
    file: 'app/src/ui/app-error.tsx',
    edits: [
      // Raw git errors are drawn as themed lines instead of a black terminal box.
      [
        /return <Terminal terminalOutput=\{e\.message\} rows=\{15\} cols=\{80\} \/>/,
        `return (
        <div className="flump-error-box">
          {e.message
            .split(/\\r?\\n/)
            .filter(l => l.trim().length > 0)
            .map((line, i, all) => {
              const m = /^(fatal|error):\\s*(.*)$/i.exec(line)
              const cls = m
                ? 'flump-error-line flump-error-bad'
                : i === 0 && all.length > 1
                ? 'flump-error-line flump-error-ctx'
                : 'flump-error-line'
              return (
                <div key={i} className={cls}>
                  {m ? m[2] : line}
                </div>
              )
            })}
        </div>
      )`,
        'themed git errors',
      ],
    ],
  },
  {
    file: 'app/src/ui/preferences/git.tsx',
    edits: [
      // The Hooks tab only sets up loading the shell's environment for hooks, which doesn't exist on Android.
      [/\s*<span>Hooks<\/span>/, '', 'no hooks tab'],
      [/else if \(this\.selectedTabIndex === 2\) \{\s*return this\.renderHooksSettings\(\)\s*\}/, '', 'no hooks tab content'],
    ],
  },
  {
    file: 'app/src/lib/editors/launch.ts',
    edits: [[/GitHub Desktop doesn't have the proper permissions/, "GitFlumped doesn't have the proper permissions", 'editor launch error name']],
  },
  {
    file: 'app/src/lib/stores/helpers/create-tutorial-repository.ts',
    edits: [[/GitHub Desktop/g, 'GitFlumped', 'tutorial repository name']],
  },
  {
    file: 'app/src/lib/external-authorship.ts',
    edits: [[/GitHub Desktop will not/g, 'GitFlumped will not', 'external authorship messages']],
  },
  {
    file: 'app/src/ui/acknowledgements/acknowledgements.tsx',
    edits: [
      // The licenses dialog is about this app, not GitHub Desktop.
      [/const WebsiteURL = '[^']*'/, "const WebsiteURL = 'https://github.com/' + __ANDROID_REPO__", 'licenses website'],
      [/const RepositoryURL = '[^']*'/, "const RepositoryURL = 'https://github.com/' + __ANDROID_REPO__", 'licenses repository'],
      [/GitHub Desktop<\/LinkButton> is an open/, 'GitFlumped</LinkButton> is an open', 'licenses intro'],
      [/GitHub Desktop also distributes/, 'GitFlumped also distributes', 'licenses libraries line'],
      // our list has no guaranteed first entry, so skip the app's own entry by name
      [/if \(index === 0\) \{/, "if (key.startsWith('desktop@')) {", 'licenses skip own entry'],
      [
        /const entry = licenses\[key\]\n/,
        "const entry = licenses[key] ?? licenses[Object.keys(licenses).find(k => k.startsWith('desktop@')) as string]\n",
        'licenses own entry',
      ],
      [/\{entry\.sourceText\}/, '{entry?.sourceText}', 'licenses own text'],
    ],
  },
]

module.exports = function (source) {
  const file = this.resourcePath.replace(/\\/g, '/')
  for (const patch of patches) {
    if (!file.endsWith(patch.file)) {
      continue
    }
    for (const [from, to, label] of patch.edits) {
      const next = source.replace(from, to)
      if (next === source) {
        this.emitWarning(
          new Error(`android patch "${label}" did not apply to ${patch.file}; upstream changed?`)
        )
      }
      source = next
    }
  }
  // Everything the person can read in the app says GitFlumped, not GitHub Desktop.
  // (The legal terms text and anything outside the UI and app store are left alone.)
  if (
    (file.includes('/app/src/ui/') || file.endsWith('/app/src/lib/stores/app-store.ts')) &&
    !file.endsWith('/terms-and-conditions.tsx')
  ) {
    source = source.replace(/GitHub(\s+)Desktop(?![\w/]|\.lnk)/g, 'GitFlumped')
    // "Show in your File Manager" is just "Show in File Manager"
    source = source.replace(/\byour File Manager\b/g, 'File Manager')
  }
  return source
}
