import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import wxtConfig from '../../wxt.config'
import { ALL_ADAPTERS, allHostPermissions } from './adapters/registry'
import { formatCapture } from './format/format'
import { SITE_IDS, THREAD_SITE_IDS } from './model/types'

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(THIS_DIR, '../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')

const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx)$/
const SOURCE_EXT_RE = /\.(ts|tsx)$/

interface ModuleImport {
  readonly spec: string
  readonly resolved: string | undefined
  readonly isTypeOnly: boolean
  readonly importedNames: readonly string[]
  readonly hasNamespaceImport: boolean
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function relFromRoot(absPath: string): string {
  return toPosix(path.relative(REPO_ROOT, absPath))
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkSourceFiles(full, out)
    } else if (SOURCE_EXT_RE.test(entry.name)) {
      out.push(relFromRoot(full))
    }
  }
  return out
}

const ALL_SRC_FILES = walkSourceFiles(SRC_ROOT).toSorted()
const NON_TEST_SRC_FILES = ALL_SRC_FILES.filter((file) => !TEST_FILE_RE.test(file))
const ALL_TSX_FILES = NON_TEST_SRC_FILES.filter((file) => file.endsWith('.tsx'))

const astCache = new Map<string, ts.SourceFile>()

function getSourceFile(relPath: string): ts.SourceFile {
  const cached = astCache.get(relPath)
  if (cached !== undefined) return cached
  const absPath = path.join(REPO_ROOT, relPath)
  const text = readFileSync(absPath, 'utf8')
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, kind)
  astCache.set(relPath, sf)
  return sf
}

function resolveRelativeImport(fromRelPath: string, spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined
  const base = path.resolve(REPO_ROOT, path.dirname(fromRelPath), spec)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return relFromRoot(candidate)
    }
  }
  return relFromRoot(base)
}

function visitAst(node: ts.Node, visitor: (current: ts.Node) => void): void {
  visitor(node)
  ts.forEachChild(node, (child) => visitAst(child, visitor))
}

const importsCache = new Map<string, readonly ModuleImport[]>()

function getModuleImports(relPath: string): readonly ModuleImport[] {
  const cached = importsCache.get(relPath)
  if (cached !== undefined) return cached

  const sf = getSourceFile(relPath)
  const imports: ModuleImport[] = []

  visitAst(sf, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      const clause = node.importClause
      const importedNames: string[] = []
      let hasNamespaceImport = false

      if (clause?.name !== undefined) {
        importedNames.push('default')
      }
      if (clause?.namedBindings !== undefined) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          hasNamespaceImport = true
        } else {
          for (const elem of clause.namedBindings.elements) {
            importedNames.push((elem.propertyName ?? elem.name).text)
          }
        }
      }

      const isTypeOnly = Boolean(
        clause !== undefined &&
        (clause.isTypeOnly ||
          (clause.name === undefined &&
            clause.namedBindings !== undefined &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((elem) => elem.isTypeOnly))),
      )

      imports.push({
        spec,
        resolved: resolveRelativeImport(relPath, spec),
        isTypeOnly,
        importedNames,
        hasNamespaceImport,
      })
      return
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text
      const importedNames: string[] = []
      let hasNamespaceImport = false

      if (node.exportClause === undefined) {
        hasNamespaceImport = true
      } else if (ts.isNamespaceExport(node.exportClause)) {
        hasNamespaceImport = true
      } else {
        for (const elem of node.exportClause.elements) {
          importedNames.push((elem.propertyName ?? elem.name).text)
        }
      }

      const isTypeOnly = Boolean(
        node.isTypeOnly ||
        (node.exportClause !== undefined &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.length > 0 &&
          node.exportClause.elements.every((elem) => elem.isTypeOnly)),
      )

      imports.push({
        spec,
        resolved: resolveRelativeImport(relPath, spec),
        isTypeOnly,
        importedNames,
        hasNamespaceImport,
      })
      return
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0
    ) {
      const firstArg = node.arguments[0]
      if (firstArg !== undefined && ts.isStringLiteral(firstArg)) {
        const spec = firstArg.text
        imports.push({
          spec,
          resolved: resolveRelativeImport(relPath, spec),
          isTypeOnly: false,
          importedNames: [],
          hasNamespaceImport: true,
        })
      }
    }
  })

  importsCache.set(relPath, imports)
  return imports
}

function getPropertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }
  return undefined
}

function findIdentifiers(relPath: string, targetNames: ReadonlySet<string>): string[] {
  const sf = getSourceFile(relPath)
  const hits: string[] = []
  visitAst(sf, (node) => {
    if (ts.isIdentifier(node) && targetNames.has(node.text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
      hits.push(`${relPath}:${line + 1} (${node.text})`)
    }
  })
  return hits
}

function findStringLiteralsMatching(
  relPath: string,
  predicate: (value: string) => boolean,
): string[] {
  const sf = getSourceFile(relPath)
  const hits: string[] = []
  visitAst(sf, (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (predicate(node.text)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        hits.push(`${relPath}:${line + 1}`)
      }
    }
  })
  return hits
}

function matchesMemberChain(node: ts.Node, chain: readonly string[]): boolean {
  if (chain.length === 0) return false
  if (chain.length === 1) {
    return ts.isIdentifier(node) && node.text === chain[0]
  }
  const prop = chain[chain.length - 1]
  const prefix = chain.slice(0, -1)
  if (ts.isPropertyAccessExpression(node) && node.name.text === prop) {
    return matchesMemberChain(node.expression, prefix)
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteral(node.argumentExpression) &&
    node.argumentExpression.text === prop
  ) {
    return matchesMemberChain(node.expression, prefix)
  }
  return false
}

function findMemberChains(relPath: string, chain: readonly string[]): string[] {
  const sf = getSourceFile(relPath)
  const hits: string[] = []
  visitAst(sf, (node) => {
    if (matchesMemberChain(node, chain)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
      hits.push(`${relPath}:${line + 1}`)
    }
  })
  return hits
}

function findDestructuredPropertyFrom(
  relPath: string,
  sourceChain: readonly string[],
  propName: string,
): string[] {
  const sf = getSourceFile(relPath)
  const hits: string[] = []
  visitAst(sf, (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined &&
      matchesMemberChain(node.initializer, sourceChain)
    ) {
      for (const elem of node.name.elements) {
        const key =
          elem.propertyName !== undefined
            ? getPropertyNameText(elem.propertyName)
            : elem.name.getText(sf)
        if (key === propName) {
          const { line } = sf.getLineAndCharacterOfPosition(elem.getStart(sf))
          hits.push(`${relPath}:${line + 1}`)
        }
      }
    }
  })
  return hits
}

function findDefineContentScriptOptions(relPath: string): ts.ObjectLiteralExpression | undefined {
  const sf = getSourceFile(relPath)
  let found: ts.ObjectLiteralExpression | undefined
  visitAst(sf, (node) => {
    if (
      found === undefined &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineContentScript' &&
      node.arguments.length > 0
    ) {
      const arg = node.arguments[0]
      if (arg !== undefined && ts.isObjectLiteralExpression(arg)) {
        found = arg
      }
    }
  })
  return found
}

function readObjectLiteralProp(
  obj: ts.ObjectLiteralExpression,
  propName: string,
): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && getPropertyNameText(prop.name) === propName) {
      return prop.initializer
    }
  }
  return undefined
}

function checkForbiddenImports(
  files: readonly string[],
  isForbidden: (imp: ModuleImport) => boolean,
): string[] {
  const violations: string[] = []
  for (const file of files) {
    for (const imp of getModuleImports(file)) {
      if (isForbidden(imp)) {
        violations.push(`${file} -> ${imp.resolved ?? imp.spec}`)
      }
    }
  }
  return violations
}

function transitiveValueImportTrails(roots: readonly string[]): Map<string, readonly string[]> {
  const visited = new Map<string, readonly string[]>()
  const queue: Array<{ file: string; trail: readonly string[] }> = roots.map((root) => ({
    file: root,
    trail: [root],
  }))

  let index = 0
  while (index < queue.length) {
    const current = queue[index]
    index += 1
    if (current === undefined || visited.has(current.file)) continue
    visited.set(current.file, current.trail)

    for (const imp of getModuleImports(current.file)) {
      if (imp.isTypeOnly || imp.resolved === undefined) continue
      if (!existsSync(path.join(REPO_ROOT, imp.resolved))) continue
      if (!visited.has(imp.resolved)) {
        queue.push({ file: imp.resolved, trail: [...current.trail, imp.resolved] })
      }
    }
  }

  return visited
}

function getJsxStringAttr(
  attributes: ts.JsxAttributes,
  attrName: string,
): { present: boolean; value: string | undefined } {
  for (const prop of attributes.properties) {
    if (!ts.isJsxAttribute(prop) || prop.name.getText() !== attrName) continue
    if (prop.initializer === undefined) return { present: true, value: undefined }
    if (ts.isStringLiteral(prop.initializer)) {
      return { present: true, value: prop.initializer.text }
    }
    if (
      ts.isJsxExpression(prop.initializer) &&
      prop.initializer.expression !== undefined &&
      ts.isStringLiteral(prop.initializer.expression)
    ) {
      return { present: true, value: prop.initializer.expression.text }
    }
    return { present: true, value: undefined }
  }
  return { present: false, value: undefined }
}

function readPackageJson(): {
  packageManager?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
} {
  const raw = readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
  return JSON.parse(raw) as {
    packageManager?: string
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
}

describe('architecture invariants', () => {
  describe('package manager & lockfile guard', () => {
    it('pins bun as package manager, omits @types/chrome, and keeps only bun.lock', () => {
      const pkg = readPackageJson()
      expect(pkg.packageManager).toBeDefined()
      expect(pkg.packageManager?.startsWith('bun@')).toBe(true)
      expect(pkg.dependencies?.['@types/chrome']).toBeUndefined()
      expect(pkg.devDependencies?.['@types/chrome']).toBeUndefined()

      const forbiddenLockfiles = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml'].filter(
        (file) => existsSync(path.join(REPO_ROOT, file)),
      )
      expect(forbiddenLockfiles).toEqual([])
    })
  })

  describe('manifest contract', () => {
    it('derives host_permissions from adapter registry plus explicit non-adapter allowlist only', () => {
      const rawManifest = wxtConfig.manifest
      const manifest =
        rawManifest !== undefined &&
        typeof rawManifest === 'object' &&
        !(rawManifest instanceof Promise)
          ? rawManifest
          : undefined
      expect(manifest).toBeDefined()

      const hostPermissions = manifest?.host_permissions ?? []
      const adapterHosts = allHostPermissions()
      const adapterHostSet = new Set(adapterHosts)
      const nonAdapterAllowlist = new Set([
        'https://notebooklm.google.com/*',
        'https://www.googleapis.com/*',
        'https://*.convex.cloud/*',
      ])

      const missingAdapterHosts = adapterHosts.filter((host) => !hostPermissions.includes(host))
      expect(missingAdapterHosts).toEqual([])

      const unexpectedNonAdapterHosts = hostPermissions.filter(
        (host) => !adapterHostSet.has(host) && !nonAdapterAllowlist.has(host),
      )
      expect(unexpectedNonAdapterHosts).toEqual([])

      const allPermissionStrings = [
        ...hostPermissions,
        ...(manifest?.optional_host_permissions ?? []),
        ...(manifest?.permissions ?? []),
        ...(manifest?.optional_permissions ?? []),
      ]

      expect(allPermissionStrings).not.toContain('<all_urls>')
      expect(allPermissionStrings).not.toContain('http://*/*')
      expect(allPermissionStrings).not.toContain('https://*/*')
      expect(allPermissionStrings.filter((entry) => entry.includes('accounts.google.com'))).toEqual(
        [],
      )
      expect(allPermissionStrings).not.toContain('debugger')
      expect(manifest !== undefined && 'externally_connectable' in manifest).toBe(false)
    })
  })

  describe('adapter registry contract', () => {
    it('registers unique valid adapters covering every src/core/adapters/* directory and excludes web', () => {
      const ids = ALL_ADAPTERS.map((adapter) => adapter.id)
      const uniqueIds = new Set(ids)
      expect(uniqueIds.size).toBe(ids.length)
      expect(ids).not.toContain('web')

      const siteIdSet = new Set<string>(SITE_IDS)
      const invalidIds = ids.filter((id) => !siteIdSet.has(id))
      expect(invalidIds).toEqual([])

      const emptyHostMatches = ALL_ADAPTERS.filter(
        (adapter) =>
          adapter.hostMatch.length === 0 || adapter.hostMatch.some((host) => host.trim() === ''),
      ).map((adapter) => adapter.id)
      expect(emptyHostMatches).toEqual([])

      const adapterDirs = readdirSync(path.join(SRC_ROOT, 'core/adapters'), {
        withFileTypes: true,
      })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .toSorted()
      expect(ids.toSorted()).toEqual(adapterDirs)
    })
  })

  describe('X content-script contract', () => {
    it('requires both X content scripts to use X_CONTENT_MATCHES and runAt document_start', () => {
      const failures: string[] = []
      for (const relPath of ['src/entrypoints/x.content.ts', 'src/entrypoints/x-tee.content.ts']) {
        const imports = getModuleImports(relPath)
        const importsXMatches = imports.some(
          (imp) =>
            imp.resolved === 'src/core/adapters/x/adapter.ts' &&
            imp.importedNames.includes('X_CONTENT_MATCHES'),
        )
        if (!importsXMatches) failures.push(`${relPath}: missing import X_CONTENT_MATCHES`)

        const options = findDefineContentScriptOptions(relPath)
        if (options === undefined) {
          failures.push(`${relPath}: missing defineContentScript({...}) call`)
          continue
        }

        const runAt = readObjectLiteralProp(options, 'runAt')
        const runAtValue = runAt !== undefined && ts.isStringLiteral(runAt) ? runAt.text : undefined
        if (runAtValue !== 'document_start') {
          failures.push(`${relPath}: expected runAt 'document_start', got ${String(runAtValue)}`)
        }

        const matches = readObjectLiteralProp(options, 'matches')
        if (!(matches?.getText(getSourceFile(relPath)).includes('X_CONTENT_MATCHES') ?? false)) {
          failures.push(`${relPath}: matches does not reference X_CONTENT_MATCHES`)
        }
      }
      expect(failures).toEqual([])
    })

    it('keeps x-tee.content.ts in MAIN world without browser, chrome, JSON.parse, or fx/services', () => {
      const relPath = 'src/entrypoints/x-tee.content.ts'
      const options = findDefineContentScriptOptions(relPath)
      const world = options !== undefined ? readObjectLiteralProp(options, 'world') : undefined
      expect(world !== undefined && ts.isStringLiteral(world) ? world.text : undefined).toBe('MAIN')

      expect(findIdentifiers(relPath, new Set(['browser', 'chrome']))).toEqual([])
      expect(findMemberChains(relPath, ['JSON', 'parse'])).toEqual([])
      expect(findDestructuredPropertyFrom(relPath, ['JSON'], 'parse')).toEqual([])
      expect(
        checkForbiddenImports([relPath], (imp) => imp.resolved === 'src/core/fx/services.ts'),
      ).toEqual([])
    })
  })

  describe('global WXT & browser conventions', () => {
    it('never references chrome identifier in src/ or wxt.config.ts', () => {
      const files = [...NON_TEST_SRC_FILES, 'wxt.config.ts']
      const hits = files.flatMap((file) => findIdentifiers(file, new Set(['chrome'])))
      expect(hits).toEqual([])
    })

    it('never imports wxt auto-imported globals', () => {
      const forbidden = new Set([
        'wxt/browser',
        'wxt/utils/define-background',
        'wxt/utils/define-content-script',
      ])
      const violations = checkForbiddenImports([...NON_TEST_SRC_FILES, 'wxt.config.ts'], (imp) =>
        forbidden.has(imp.spec),
      )
      expect(violations).toEqual([])
    })
  })

  describe('module dependency boundaries', () => {
    it('prevents src/core/** from importing preact, entrypoints, or components', () => {
      const coreFiles = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/'))
      const violations = checkForbiddenImports(
        coreFiles,
        (imp) =>
          imp.spec === 'preact' ||
          imp.spec.startsWith('preact/') ||
          (imp.resolved !== undefined &&
            (imp.resolved.startsWith('src/entrypoints/') ||
              imp.resolved.startsWith('src/components/'))),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/format/** independent of ingest, queue, watch, accounts, and backup', () => {
      const files = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/format/'))
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          /^src\/core\/(ingest|queue|watch|accounts|backup)\//.test(imp.resolved),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/model/** independent of adapters, format, ingest, queue, watch, notebooks, and backup', () => {
      const files = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/model/'))
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          /^src\/core\/(adapters|format|ingest|queue|watch|notebooks|backup)\//.test(imp.resolved),
      )
      expect(violations).toEqual([])
    })

    it('keeps pure adapter parser modules free of fx/services, fx/layers*, fx/runtime*, ingest, queue, and watch', () => {
      const files = NON_TEST_SRC_FILES.filter((file) =>
        /^src\/core\/adapters\/[^/]+\/(parse|extract|graphql|video|transcript)\.ts$/.test(file),
      )
      expect(files.length).toBeGreaterThan(0)
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          /^src\/core\/(fx\/(services\.ts|layers|runtime)|ingest\/|queue\/|watch\/)/.test(
            imp.resolved,
          ),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/queue/** independent of settings, adapters, dom/selectors, and notebooks-cache', () => {
      const files = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/queue/'))
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          (imp.resolved === 'src/core/settings.ts' ||
            imp.resolved.startsWith('src/core/adapters/') ||
            imp.resolved === 'src/core/ingest/dom/selectors.ts' ||
            imp.resolved === 'src/core/store/notebooks-cache.ts'),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/watch/** independent of settings, ingest/rpc/**, ingest/notebooklm, and notebooks-cache', () => {
      const files = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/watch/'))
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          (imp.resolved === 'src/core/settings.ts' ||
            imp.resolved.startsWith('src/core/ingest/rpc/') ||
            imp.resolved === 'src/core/ingest/notebooklm.ts' ||
            imp.resolved === 'src/core/store/notebooks-cache.ts'),
      )
      expect(violations).toEqual([])
    })

    it('prevents ownership, catalog, and source console from importing mutable settings', () => {
      const files = [
        'src/core/accounts/ownership.ts',
        'src/core/notebooks/catalog.ts',
        'src/core/ingest/sources/console.ts',
      ]
      const violations = checkForbiddenImports(
        files,
        (imp) => imp.resolved === 'src/core/settings.ts',
      )
      expect(violations).toEqual([])
    })

    it('prevents notebooks/workspace.ts from importing ingest/rpc, ingest/dom, accounts/discover, or accounts/parse', () => {
      const violations = checkForbiddenImports(
        ['src/core/notebooks/workspace.ts'],
        (imp) =>
          imp.resolved !== undefined &&
          (imp.resolved.startsWith('src/core/ingest/rpc/') ||
            imp.resolved.startsWith('src/core/ingest/dom/') ||
            imp.resolved === 'src/core/accounts/discover.ts' ||
            imp.resolved === 'src/core/accounts/parse.ts'),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/context-menu/** independent of queue and ingest', () => {
      const files = NON_TEST_SRC_FILES.filter((file) => file.startsWith('src/core/context-menu/'))
      const violations = checkForbiddenImports(
        files,
        (imp) =>
          imp.resolved !== undefined &&
          (imp.resolved.startsWith('src/core/queue/') ||
            imp.resolved.startsWith('src/core/ingest/')),
      )
      expect(violations).toEqual([])
    })

    it('keeps src/core/store/ledger.ts independent of ingest/units and adapters', () => {
      const violations = checkForbiddenImports(
        ['src/core/store/ledger.ts'],
        (imp) =>
          imp.resolved !== undefined &&
          (imp.resolved === 'src/core/ingest/units.ts' ||
            imp.resolved.startsWith('src/core/adapters/')),
      )
      expect(violations).toEqual([])
    })
  })

  describe('single choke points & security boundaries', () => {
    it('restricts fetchSession imports exclusively to src/core/accounts/ownership.ts', () => {
      const importers = NON_TEST_SRC_FILES.filter((file) =>
        getModuleImports(file).some(
          (imp) =>
            imp.resolved === 'src/core/ingest/rpc/client.ts' &&
            (imp.importedNames.includes('fetchSession') || imp.hasNamespaceImport),
        ),
      )
      expect(importers).toEqual(['src/core/accounts/ownership.ts'])
    })

    it('restricts store/notebooks-cache imports exclusively to src/core/notebooks/catalog.ts', () => {
      const importers = NON_TEST_SRC_FILES.filter((file) =>
        getModuleImports(file).some((imp) => imp.resolved === 'src/core/store/notebooks-cache.ts'),
      )
      expect(importers).toEqual(['src/core/notebooks/catalog.ts'])
    })

    it('restricts addTextSource and addYoutubeSource imports exclusively to src/core/ingest/notebooklm.ts', () => {
      const importers = NON_TEST_SRC_FILES.filter((file) =>
        getModuleImports(file).some(
          (imp) =>
            imp.resolved === 'src/core/ingest/rpc/client.ts' &&
            (imp.importedNames.includes('addTextSource') ||
              imp.importedNames.includes('addYoutubeSource') ||
              imp.hasNamespaceImport),
        ),
      )
      expect(importers).toEqual(['src/core/ingest/notebooklm.ts'])
    })

    it('restricts sendIngestUnit imports exclusively to src/core/queue/drain.ts', () => {
      const importers = NON_TEST_SRC_FILES.filter((file) =>
        getModuleImports(file).some(
          (imp) =>
            imp.resolved === 'src/core/ingest/notebooklm.ts' &&
            (imp.importedNames.includes('sendIngestUnit') || imp.hasNamespaceImport),
        ),
      )
      expect(importers).toEqual(['src/core/queue/drain.ts'])
    })

    it('restricts browser.scripting references exclusively to src/core/fx/layers.ts', () => {
      const referencers = NON_TEST_SRC_FILES.filter(
        (file) =>
          findMemberChains(file, ['browser', 'scripting']).length > 0 ||
          findDestructuredPropertyFrom(file, ['browser'], 'scripting').length > 0,
      )
      expect(referencers).toEqual(['src/core/fx/layers.ts'])
    })

    it('isolates batchexecute URL literals to src/core/ingest/rpc/protocol.ts', () => {
      const filesWithLiteral = NON_TEST_SRC_FILES.filter(
        (file) =>
          findStringLiteralsMatching(file, (value) => value.includes('batchexecute')).length > 0,
      )
      expect(filesWithLiteral).toEqual(['src/core/ingest/rpc/protocol.ts'])
    })

    it('never leaks NblmSession, csrfToken, or fSid into messaging, popup, or components', () => {
      const boundaryFiles = NON_TEST_SRC_FILES.filter(
        (file) =>
          file === 'src/core/messaging.ts' ||
          file.startsWith('src/entrypoints/popup/') ||
          file.startsWith('src/components/'),
      )
      const secrets = new Set(['NblmSession', 'csrfToken', 'fSid'])
      const violations = [
        ...boundaryFiles.flatMap((file) => findIdentifiers(file, secrets)),
        ...boundaryFiles.flatMap((file) =>
          findStringLiteralsMatching(file, (value) => secrets.has(value)),
        ),
      ]
      expect(violations).toEqual([])
    })

    it('prevents src/core/ingest/** (except export.ts) from reading .jsonl', () => {
      const ingestFiles = NON_TEST_SRC_FILES.filter(
        (file) => file.startsWith('src/core/ingest/') && file !== 'src/core/ingest/export.ts',
      )
      const violations: string[] = []
      for (const file of ingestFiles) {
        const sf = getSourceFile(file)
        visitAst(sf, (node) => {
          if (ts.isPropertyAccessExpression(node) && node.name.text === 'jsonl') {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
            violations.push(`${file}:${line + 1} (.jsonl)`)
          } else if (
            ts.isElementAccessExpression(node) &&
            ts.isStringLiteral(node.argumentExpression) &&
            node.argumentExpression.text === 'jsonl'
          ) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
            violations.push(`${file}:${line + 1} (['jsonl'])`)
          } else if (ts.isBindingElement(node)) {
            const key =
              node.propertyName !== undefined
                ? getPropertyNameText(node.propertyName)
                : ts.isIdentifier(node.name)
                  ? node.name.text
                  : undefined
            if (key === 'jsonl') {
              const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
              violations.push(`${file}:${line + 1} ({ jsonl })`)
            }
          }
        })
        violations.push(...findStringLiteralsMatching(file, (value) => value.includes('.jsonl')))
      }
      expect(violations).toEqual([])
    })

    it('forbids Effect.promise escape hatches in src/core/router.ts', () => {
      const file = 'src/core/router.ts'
      expect(findMemberChains(file, ['Effect', 'promise'])).toEqual([])
      expect(findDestructuredPropertyFrom(file, ['Effect'], 'promise')).toEqual([])
    })

    it('keeps CaptureOptions keys capability-named (never containing a site ID)', () => {
      const sf = getSourceFile('src/core/adapters/types.ts')
      const keys: string[] = []
      visitAst(sf, (node) => {
        if (ts.isInterfaceDeclaration(node) && node.name.text === 'CaptureOptions') {
          for (const member of node.members) {
            if (ts.isPropertySignature(member)) {
              const name = getPropertyNameText(member.name)
              if (name !== undefined) keys.push(name)
            }
          }
        } else if (
          ts.isTypeAliasDeclaration(node) &&
          node.name.text === 'CaptureOptions' &&
          ts.isTypeLiteralNode(node.type)
        ) {
          for (const member of node.type.members) {
            if (ts.isPropertySignature(member)) {
              const name = getPropertyNameText(member.name)
              if (name !== undefined) keys.push(name)
            }
          }
        }
      })

      expect(keys.length).toBeGreaterThan(0)
      const siteIdSet = new Set<string>(SITE_IDS)
      const offending = keys.filter((key) => {
        const lower = key.toLowerCase()
        if (siteIdSet.has(lower)) return true
        const tokens = key.split(/(?=[A-Z])|[_-]/).map((token) => token.toLowerCase())
        return tokens.some((token) => siteIdSet.has(token))
      })
      expect(offending).toEqual([])
    })

    it('restricts raw browser.storage.local access to allowlisted boundary files', () => {
      const allowlist = new Set([
        'src/core/fx/layers.ts',
        'src/core/debug.ts',
        'src/entrypoints/notebooklm.content.ts',
        'src/entrypoints/background.ts',
      ])
      const unauthorized = NON_TEST_SRC_FILES.filter(
        (file) =>
          !allowlist.has(file) &&
          (findMemberChains(file, ['browser', 'storage', 'local']).length > 0 ||
            findDestructuredPropertyFrom(file, ['browser', 'storage'], 'local').length > 0),
      )
      expect(unauthorized).toEqual([])
    })
  })

  describe('popup runtime bundle isolation', () => {
    it('prevents popup entrypoints, components, and runtime-popup from transitively importing SW-only modules', () => {
      const popupRoots = [
        ...NON_TEST_SRC_FILES.filter(
          (file) => file.startsWith('src/entrypoints/popup/') || file.startsWith('src/components/'),
        ),
        'src/core/fx/runtime-popup.ts',
      ]

      const reached = transitiveValueImportTrails(popupRoots)
      const forbiddenExact = new Set([
        'src/core/fx/runtime.ts',
        'src/core/fx/layers.ts',
        'src/core/router.ts',
        'src/core/store/ledger.ts',
        'src/core/store/notebooks-cache.ts',
        'src/core/ingest/units.ts',
      ])

      const violations: string[] = []
      for (const [target, trail] of reached) {
        if (forbiddenExact.has(target) || target.startsWith('src/core/ingest/rpc/')) {
          violations.push(trail.join(' -> '))
        }
      }
      expect(violations).toEqual([])
    })
  })

  describe('Preact JSX rules', () => {
    it('requires non-checkbox/non-radio <input> elements to use onInput rather than onChange', () => {
      const violations: string[] = []
      for (const file of ALL_TSX_FILES) {
        const sf = getSourceFile(file)
        visitAst(sf, (node) => {
          if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return
          if (!ts.isIdentifier(node.tagName) || node.tagName.text !== 'input') return

          const typeAttr = getJsxStringAttr(node.attributes, 'type')
          const isCheckable = typeAttr.value === 'checkbox' || typeAttr.value === 'radio'
          if (isCheckable) return

          const onChangeAttr = getJsxStringAttr(node.attributes, 'onChange')
          if (onChangeAttr.present) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
            violations.push(`${file}:${line + 1} (<input type="${typeAttr.value ?? ''}" onChange>)`)
          }
        })
      }
      expect(violations).toEqual([])
    })
  })

  describe('eval-driven recurring failure-mode invariants', () => {
    it('requires every rpcCall() invocation in rpc/client.ts to pass an explicit retry policy', () => {
      const file = 'src/core/ingest/rpc/client.ts'
      const sf = getSourceFile(file)
      const callsWithoutExplicitRetry: string[] = []
      const nonIdempotentRetryViolations: string[] = []
      const nonIdempotentHelpers = new Set([
        'createNotebook',
        'addYoutubeSource',
        'addTextSource',
        'refreshSource',
      ])

      const inspectCalls = (node: ts.Node, enclosingFn: string | undefined) => {
        let currentFn = enclosingFn
        if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
          currentFn = node.name.text
        }
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'rpcCall'
        ) {
          const optsArg = node.arguments[5]
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
          if (optsArg === undefined || !ts.isObjectLiteralExpression(optsArg)) {
            callsWithoutExplicitRetry.push(`${file}:${line + 1} (${currentFn ?? 'top-level'})`)
          } else {
            const retryProp = optsArg.properties.find(
              (prop): prop is ts.PropertyAssignment =>
                ts.isPropertyAssignment(prop) &&
                ts.isIdentifier(prop.name) &&
                prop.name.text === 'retry',
            )
            if (retryProp === undefined) {
              callsWithoutExplicitRetry.push(`${file}:${line + 1} (${currentFn ?? 'top-level'})`)
            } else if (
              currentFn !== undefined &&
              nonIdempotentHelpers.has(currentFn) &&
              retryProp.initializer.kind !== ts.SyntaxKind.FalseKeyword
            ) {
              nonIdempotentRetryViolations.push(`${file}:${line + 1} (${currentFn})`)
            }
          }
        }
        ts.forEachChild(node, (child) => inspectCalls(child, currentFn))
      }

      inspectCalls(sf, undefined)
      expect(callsWithoutExplicitRetry).toEqual([])
      expect(nonIdempotentRetryViolations).toEqual([])
    })

    it('forbids duplicate local isRecord helpers outside src/core/fx/guards.ts', () => {
      const duplicates: string[] = []
      for (const file of NON_TEST_SRC_FILES) {
        if (file === 'src/core/fx/guards.ts') continue
        const sf = getSourceFile(file)
        visitAst(sf, (node) => {
          if (ts.isFunctionDeclaration(node) && node.name?.text === 'isRecord') {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
            duplicates.push(`${file}:${line + 1}`)
          }
        })
      }
      expect(duplicates).toEqual([])
    })

    it('ensures formatCapture derives <site>:<nativeId> (never raw URL) for every thread site', () => {
      const sampleThreadUrls: Record<
        (typeof THREAD_SITE_IDS)[number],
        { url: string; id: string }
      > = {
        reddit: { url: 'https://www.reddit.com/r/typescript/comments/abc123/title/', id: 'abc123' },
        hackernews: { url: 'https://news.ycombinator.com/item?id=42000', id: '42000' },
        x: { url: 'https://x.com/alice/status/1900000000000000001', id: '1900000000000000001' },
      }
      for (const site of THREAD_SITE_IDS) {
        const sample = sampleThreadUrls[site]
        const doc = formatCapture(
          {
            kind: 'thread',
            thread: {
              site,
              url: sample.url,
              title: 'Sample',
              author: { name: 'alice' },
              posts: [{ id: '1', author: { name: 'alice' }, depth: 0, text: 'hello', byOp: true }],
            },
          },
          undefined,
          () => '2026-07-01T00:00:00.000Z',
        )
        expect(doc.id).toBe(`${site}:${sample.id}`)
      }
    })
  })
})
