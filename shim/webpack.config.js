/**
 * Bundles GitHub Desktop's real UI (renderer + syntax highlighter worker) for
 * an Android WebView. Run from the upstream checkout root with this folder
 * copied to <upstream>/android-shim.
 *
 *   DESKTOP_DIR=<upstream> OUT_DIR=<out> npx webpack --config android-shim/webpack.config.js
 */
const path = require('path')
const fs = require('fs')
const webpack = require('webpack')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const MiniCssExtractPlugin = require('mini-css-extract-plugin')

const shim = __dirname
const upstream = path.resolve(process.env.DESKTOP_DIR || path.join(shim, '..'))
const appSrc = path.join(upstream, 'app', 'src')
const outDir = path.resolve(process.env.OUT_DIR || path.join(upstream, 'android-out', 'www'))
const pkg = JSON.parse(fs.readFileSync(path.join(upstream, 'app', 'package.json'), 'utf8'))
const s = JSON.stringify

const version = process.env.APP_VERSION || pkg.version
const secret = process.env.DESKTOP_OAUTH_CLIENT_SECRET
// Desktop's published development OAuth app. Replace by setting the
// DESKTOP_OAUTH_CLIENT_ID / DESKTOP_OAUTH_CLIENT_SECRET build variables.
const devClientId = '3a723b10ac5575cc5bb9'
const devClientSecret = '22c34d87789a365981ed921352a7b9a8c3f69d54'

const defines = {
  __OAUTH_CLIENT_ID__: s(process.env.DESKTOP_OAUTH_CLIENT_ID || devClientId),
  __OAUTH_SECRET__: s(secret || devClientSecret),
  __DARWIN__: false,
  __WIN32__: false,
  __LINUX__: true,
  __APP_NAME__: s('GitFlumped'),
  __APP_VERSION__: s(version),
  __DEV__: false,
  __DEV_SECRETS__: !secret,
  __RELEASE_CHANNEL__: s('production'),
  __UPDATES_URL__: s(''),
  __ANDROID_REPO__: s(process.env.GITHUB_REPOSITORY || 'desktop/desktop'),
  __CHANGELOG_URL__: s('https://central.github.com/deployments/desktop/desktop/changelog.json'),
  __ERROR_REPORTING_ENDPOINT__: 'undefined',
  __NON_FATAL_ERROR_REPORTING_ENDPOINT__: 'undefined',
  __SHA__: s(process.env.DESKTOP_SHA || 'android'),
  'process.platform': s('linux'),
  'process.env.NODE_ENV': s('production'),
  'process.env.TEST_ENV': 'undefined',
}

const nodeModules = [
  path.join(upstream, 'node_modules'),
  path.join(upstream, 'app', 'node_modules'),
  'node_modules',
]

const stub = name => path.join(shim, 'stubs', `${name}.ts`)

const alias = {
  '@desktop-orig': appSrc,
  '@desktop': appSrc,
  electron$: path.join(shim, 'electron.ts'),
  fs$: path.join(shim, 'fs.ts'),
  'fs/promises$': path.join(shim, 'fs_promises.ts'),
  child_process$: path.join(shim, 'child_process.ts'),
  os$: path.join(shim, 'os.ts'),
  net$: path.join(shim, 'net.ts'),
  crypto$: path.join(shim, 'crypto.ts'),
  'path-browserify$': require.resolve('path-browserify', { paths: nodeModules }),
  path$: path.join(shim, 'path.ts'),
  stream$: require.resolve('stream-browserify', { paths: nodeModules }),
  'buffer-pkg$': require.resolve('buffer/', { paths: nodeModules }),
  buffer$: path.join(shim, 'buffer_shim.ts'),
  'util-pkg$': require.resolve('util/', { paths: nodeModules }),
  util$: path.join(shim, 'util.ts'),
  'url-legacy$': require.resolve('url/', { paths: nodeModules }),
  url$: path.join(shim, 'url.ts'),
  querystring$: path.join(shim, 'querystring.ts'),
  assert$: require.resolve('assert/', { paths: nodeModules }),
  events$: require.resolve('events/', { paths: nodeModules }),
  string_decoder$: require.resolve('string_decoder/', { paths: nodeModules }),
  keytar$: stub('keytar'),
  'registry-js$': stub('registry-js'),
  'fs-admin$': stub('fs-admin'),
  'desktop-notifications$': stub('desktop-notifications'),
  'desktop-notifications/dist/notification-callback$': stub('desktop-notifications'),
  'desktop-trampoline$': stub('desktop-trampoline'),
  'windows-argv-parser$': stub('windows-argv-parser'),
  'app-path$': stub('app-path'),
  which$: stub('which'),
  '@github/copilot-sdk$': stub('copilot-sdk'),
  'process-proxy$': stub('process-proxy'),
}

const patchRule = {
  test: /\.tsx?$/,
  include: [
    path.join(appSrc, 'ui'),
    path.join(appSrc, 'lib', 'shells'),
    path.join(appSrc, 'lib', 'is-git-on-path.ts'),
    path.join(appSrc, 'lib', 'get-account-for-repository.ts'),
    path.join(appSrc, 'lib', 'stores', 'app-store.ts'),
    path.join(appSrc, 'lib', 'stores', 'git-store.ts'),
    path.join(appSrc, 'lib', 'stats', 'stats-store.ts'),
    path.join(appSrc, 'lib', 'progress', 'lfs.ts'),
    path.join(appSrc, 'lib', 'editors', 'launch.ts'),
    path.join(appSrc, 'lib', 'stores', 'helpers', 'create-tutorial-repository.ts'),
    path.join(appSrc, 'lib', 'external-authorship.ts'),
  ],
  enforce: 'pre',
  use: [path.join(shim, 'patch_loader.js')],
}

const tsRule = {
  test: /\.tsx?$/,
  exclude: /node_modules/,
  use: [
    {
      loader: 'ts-loader',
      options: {
        transpileOnly: true,
        configFile: path.join(shim, 'tsconfig.json'),
      },
    },
  ],
}

const common = {
  mode: 'production',
  devtool: false,
  context: upstream,
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
    modules: nodeModules,
    alias,
    fallback: {
      zlib: false,
      http: false,
      https: false,
      tls: false,
      dns: false,
      tty: false,
      vm: false,
      worker_threads: false,
      async_hooks: false,
      readline: false,
      module: false,
      perf_hooks: false,
      constants: false,
      http2: false,
      v8: false,
      inspector: false,
      cluster: false,
      dgram: false,
      punycode: false,
      string_decoder: alias.string_decoder$,
      timers: false,
    },
  },
  resolveLoader: { modules: nodeModules },
  node: { __dirname: false, __filename: false },
  performance: { hints: false },
  optimization: { emitOnErrors: false, minimize: !process.env.ANDROID_DEBUG },
}

const stripNodePrefix = new webpack.NormalModuleReplacementPlugin(/^node:/, r => {
  r.request = r.request.replace(/^node:/, '')
})

const replaceRelative = (re, target, contextRe) =>
  new webpack.NormalModuleReplacementPlugin(re, r => {
    if (r.request.startsWith('@')) {
      return
    }
    if (contextRe && !contextRe.test(r.context.replace(/\\/g, '/'))) {
      return
    }
    r.request = target
  })

const renderer = {
  ...common,
  name: 'renderer',
  target: 'web',
  entry: { renderer: path.join(shim, 'entry.ts') },
  output: { path: outDir, filename: '[name].js', publicPath: '', clean: false },
  module: {
    rules: [
      patchRule,
      tsRule,
      {
        test: /\.(scss|css)$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader', 'sass-loader'],
      },
      { test: /\.(jpe?g|png|gif|ico|svg)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    new webpack.DefinePlugin({
      ...defines,
      __PROCESS_KIND__: s('ui'),
      __dirname: 'window.__ghdDirname',
    }),
    new webpack.ProvidePlugin({
      process: [path.join(shim, 'process.ts'), 'default'],
      Buffer: [require.resolve('buffer/', { paths: nodeModules }), 'Buffer'],
    }),
    stripNodePrefix,
    // app/src/lib/path.ts -> our version (asset URLs instead of file:// URLs)
    replaceRelative(/^(\.\.?\/)+(lib\/)?path$|^\.\/path$/, path.join(shim, 'path_override.ts'), /app\/src\/(lib|ui|models)(\/|$)/),
    replaceRelative(/^\.\/repository-operation-context$/, path.join(shim, 'stubs', 'repository_operation_context.ts'), /app\/src\/lib\/git$/),
    replaceRelative(/(^|\/)hooks\/with-hooks-env$|^\.\/with-hooks-env$/, path.join(shim, 'stubs', 'hooks_env.ts'), /app\/src\/lib/),
    replaceRelative(/^\.\/linux$/, path.join(shim, 'stubs', 'editors_linux.ts'), /app\/src\/lib\/editors$/),
    new MiniCssExtractPlugin({ filename: 'renderer.css' }),
    new HtmlWebpackPlugin({
      template: path.join(shim, 'index.html'),
      chunks: ['renderer'],
      inject: 'head',
      scriptLoading: 'defer',
    }),
  ],
}

const highlighter = {
  ...common,
  name: 'highlighter',
  target: 'webworker',
  entry: { highlighter: path.join(appSrc, 'highlighter', 'index') },
  output: {
    path: outDir,
    filename: '[name].js',
    library: { name: '[name]', type: 'var' },
    chunkFilename: 'highlighter/[name].js',
    publicPath: '',
  },
  optimization: {
    ...common.optimization,
    chunkIds: 'named',
    splitChunks: {
      cacheGroups: {
        modes: {
          enforce: true,
          name: mod => {
            const builtIn = /node_modules[\\/]codemirror[\\/]mode[\\/](\w+)[\\/]/i.exec(mod.resource)
            if (builtIn) {
              return `mode/${builtIn[1]}`
            }
            const external = /node_modules[\\/]codemirror-mode-(\w+)[\\/]/i.exec(mod.resource)
            if (external) {
              return `ext/${external[1]}`
            }
            return 'common'
          },
        },
      },
    },
  },
  resolve: {
    ...common.resolve,
    alias: {
      ...alias,
      codemirror$: 'codemirror/addon/runmode/runmode.node.js',
    },
  },
  module: { rules: [tsRule] },
  plugins: [
    new webpack.DefinePlugin({ ...defines, __PROCESS_KIND__: s('highlighter') }),
    stripNodePrefix,
  ],
}

module.exports = [renderer, highlighter]
