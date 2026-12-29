# 10 — Repository layout, build tooling, and CI

Status: proposed (resolves issue #11)
Scope: the whole repository — the npm workspace, the four packages, the build/lint/test/typecheck
toolchain, the npm release strategy, and the GitHub Actions pipelines.
Depends on: §1 (vocabulary, ADR candidate H), §3 (remote addressing; package/entry-point names),
§5 (transport; module layout inside `packages/core`), §6 (testing strategy, fixture tooling, CI
job names). This section does not redefine anything owned by those sections; where it must add
detail, it names the owner.

---

## 1. Overview and invariants

The repository is a **npm workspace monorepo** with four published packages, one per surface
(ADR candidate H in `01-vocabulary-and-adrs.md`).

1. **I1 — One toolchain, one lockfile.** npm (not pnpm/yarn) is the package manager; a single
   root `package-lock.json` covers the whole workspace. Contributors run `npm ci`, never
   `npm install`, in CI.
2. **I2 — Four packages, four names.** `packages/core`, `packages/sdk`, `packages/cli`,
   `packages/server` — the directory names used in every other spec section. The npm package
   names are `@git-remote-bridge/core`, `@git-remote-bridge/sdk`, `@git-remote-bridge/cli`,
   `@git-remote-bridge/server`; the directory name is the package name minus the scope.
3. **I3 — Dependency direction is a DAG.** `core ← sdk ← cli`, `core ← server`. `core` depends on
   no other workspace package; `sdk` depends only on `core`; `cli` and `server` depend on `core`
   and `sdk`. There is no cycle, and no workspace package depends on a published version of
   another workspace package.
4. **I4 — ESM only.** Every package is ESM (`"type": "module"`). No CommonJS output, no dual
   build, no `require` interop layer. Rationale in §5.3.
5. **I5 — The check suite is one command.** `npm run check` runs lint → typecheck → build → test
   → fixtures:lint in that order and is what a contributor runs before pushing and what CI
   mirrors.
6. **I6 — No network in the default check suite.** Inherited from §6 §1. `npm run check` performs
   no host API call.
7. **I7 — Releases are per-package.** Published independently with Changesets; no "publish
   everything on every merge" step.

---

## 2. Repository tree

```
git-remote-bridge/
  package.json                     # root workspace manifest (private: true, workspaces)
  package-lock.json                # the only lockfile
  tsconfig.base.json               # shared compiler options (not a buildable project)
  tsconfig.json                    # solution file: references to all four packages
  eslint.config.js                 # ESLint 9 flat config
  .prettierrc.json                 # Prettier 3 config
  .prettierignore
  .npmrc                           # save-exact=true, engine-strict=true
  .nvmrc                           # "22"
  .node-version                    # "22.x"
  .gitignore
  .editorconfig
  README.md
  CHANGELOG.md                     # written by Changesets for the workspace root
  LICENSE
  AGENTS.md
  docs/
    spec/
      sections/                    # the Wayfinder spec sections (01, 02, 03, 05, 06, 10, …)
    adr/                           # ADR candidate H/I/J records land here
  scripts/
    record-fixtures.ts             # §6 §5.1
    verify-fixtures-live.ts        # §6 §11.3
    sanitize-fixtures.ts           # §6 §5.2
    release-verify.ts              # §8.5: checks the publish plan before `npm publish`
  packages/
    core/
      package.json                 # @git-remote-bridge/core
      tsconfig.json                # composite, references: none
      src/
        index.ts                   # public exports (Provider, canonical model, errors, config)
        model/                     # §2 canonical types
          repo.ts
          pull-request.ts
          issue.ts
          comment.ts
          label.ts
          actor.ts
          repo-ref.ts
          milestone-ref.ts
          raw-envelope.ts
          page.ts                  # Page<T> + opaque cursor helpers
        provider/                  # the unified Provider surface (ADR candidate A/F)
          provider.ts              # Provider interface
          capabilities.ts           # Capability matrix (ADR candidate G)
          bridge.ts                # createBridge(), BridgeOptions, resolveRemote wiring
        config/                    # §3 config file + remote resolution
          schema.ts
          load.ts                  # loadConfig()
          resolve.ts               # resolveRemote(), resolveRepoRef()
        adapters/                  # one directory per host (§6 §3)
          github/github-adapter.ts
          gitlab/gitlab-adapter.ts
        mapping/                   # pure DTO → canonical functions (§6 §8)
          github/map-repository.ts
          github/map-pull-request.ts
          github/map-issue.ts
          github/map-comment.ts
          github/map-label.ts
          gitlab/map-repository.ts
          gitlab/map-pull-request.ts
          gitlab/map-issue.ts
          gitlab/map-comment.ts
          gitlab/map-label.ts
        transport/                 # §5 §2 module layout, verbatim
          index.ts
          types.ts
          profile.ts
          auth.ts
          retry.ts
          ratelimit.ts
          errors.ts
          redact.ts
          transport.ts
          fetch-transport.ts
          recorded-transport.ts
          concurrency.ts
        errors/                    # normalized typed errors (issue #10 owns the class set)
          index.ts
      test/                        # §6 §3, verbatim
        support/
          fixture-loader.ts
          fixtures-integrity.test.ts
          no-network.ts
          sanitize.ts
          identities.ts
        unit/
          mapping/github/*.test.ts
          mapping/gitlab/*.test.ts
          transport/{retry,errors,ratelimit}.test.ts
        adapters/
          github/*.test.ts
          gitlab/*.test.ts
        contract/
          provider-contract.ts
          contract-expectations.ts
          provider-contract.test.ts
          contract-signature.test.ts
        live/
          github.live.test.ts
          gitlab.live.test.ts
        fixtures/
          manifest.json
          scenarios.ts
          github/*.json
          gitlab/*.json
    sdk/
      package.json                 # @git-remote-bridge/sdk
      tsconfig.json                # composite, references: ["../core"]
      src/
        index.ts                   # re-exports the SDK surface (§3 §8.3)
        client.ts                  # createBridge() → Bridge facade
        pagination.ts              # opaque-cursor helpers
        errors.ts                  # error re-exports / helpers
        types.ts
      test/
        client.test.ts
        pagination.test.ts
        errors.test.ts
    cli/
      package.json                 # @git-remote-bridge/cli  (bin: grb)
      tsconfig.json                # composite, references: ["../core", "../sdk"]
      src/
        index.ts                   # entry point; #!/usr/bin/env node
        bin.ts                     # arg parsing → exit codes
        commands/
          repo.ts
          pr.ts
          issue.ts
          comment.ts
          label.ts
          remote.ts
        output/                    # text and --json rendering
          text.ts
          json.ts
          table.ts
        globals.ts                 # global flags (§3 §8.2)
      test/
        commands.test.ts
        output.test.ts
        __golden__/                # golden stdout files (§6 §12)
    server/
      package.json                 # @git-remote-bridge/server
      tsconfig.json                # composite, references: ["../core", "../sdk"]
      src/
        index.ts                   # createServer()
        server.ts                  # node:http listener
        routes.ts                  # route table
        status-mapping.ts          # error kind → HTTP status
        middleware.ts
      test/
        routes.test.ts
        status-mapping.test.ts
  .github/
    workflows/
      ci.yml
      live-smoke.yml
      record-fixtures.yml
      release.yml
```

Internal-folder rules (enforced by ESLint boundary rules, §6.2):

- A package's `src/` may import only from its own `src/` and from workspace packages listed in
  its `package.json` `dependencies`/`peerDependencies`. `core` may not import `sdk`, `cli`, or
  `server` (I3).
- `packages/*/test/` may import from `packages/*/src/` **by relative path** (`../../src/...`),
  never through the package's public entry point — a test must fail when a public export is
  missing. The one exception is the surface tests of `sdk`/`cli`/`server`, which import the
  public entry point on purpose.
- `test/fixtures/**` is data; no `src/` file may import from it.
- `scripts/**` is repo tooling; it is not published and may import workspace `src/` by relative
  path.

---

## 3. Package manager and runtime

| Item | Value |
|---|---|
| Package manager | **npm** (bundled with Node), version pinned in `package.json` as `"packageManager": "npm@10.9.0"` |
| Workspaces | `"workspaces": ["packages/*"]` |
| Lockfile | `package-lock.json` (lockfileVersion 3), committed |
| Node.js (local dev) | **22.x** LTS (`.nvmrc` = `22`, `.node-version` = `22.x`) |
| Node.js (supported at runtime) | **>= 20.11.0** (`"engines": { "node": ">=20.11.0", "npm": ">=10" }`) |
| Minimum reason | global `fetch`/undici and stable `node:test` are required (§5 §14 assumption 1; §6 §2) |
| `npm ci` | the only install command in CI and in the contributor quick-start |

Rationale for npm over pnpm/yarn: the workspace is four packages; npm's workspace support
(including `npm ci -w <pkg>`, `npm publish -w <pkg>`, and workspace-aware `npm pack`) is enough,
npm ships with Node (no corepack step, no second toolchain to teach contributors), and npm 10's
`overrides`/`workspaces` model keeps one lockfile that CI can install hermetically.

---

## 4. The root `package.json`

```jsonc
{
  "name": "git-remote-bridge",
  "private": true,
  "type": "module",
  "packageManager": "npm@10.9.0",
  "workspaces": ["packages/*"],
  "engines": { "node": ">=20.11.0", "npm": ">=10" },
  "scripts": {
    "build": "tsc -b tsconfig.json",
    "build:clean": "tsc -b tsconfig.json --clean",
    "typecheck": "tsc -b tsconfig.json",
    "lint": "eslint .",
    "lint:fix": "eslint . --fix",
    "format": "prettier --write .",
    "format:check": "prettier --check .",
    "test": "npm run test:unit && npm run test:adapter && npm run test:contract && npm run test:surface",
    "test:unit": "tsx --test \"packages/core/test/unit/**/*.test.ts\"",
    "test:adapter": "tsx --test \"packages/core/test/adapters/**/*.test.ts\"",
    "test:contract": "tsx --test \"packages/core/test/contract/**/*.test.ts\"",
    "test:surface": "tsx --test \"packages/sdk/test/**/*.test.ts\" \"packages/cli/test/**/*.test.ts\" \"packages/server/test/**/*.test.ts\"",
    "test:live": "GRB_LIVE=1 tsx --test \"packages/core/test/live/**/*.test.ts\"",
    "coverage": "npm run coverage:all && npm run coverage:core",
    "coverage:all": "c8 --check-coverage --lines 85 --branches 75 --functions 80 tsx --test \"packages/*/test/**/*.test.ts\"",
    "coverage:core": "c8 --include \"packages/core/src/mapping/**\" --include \"packages/core/src/adapters/**\" --check-coverage --lines 90 tsx --test \"packages/core/test/**/*.test.ts\"",
    "fixtures:lint": "tsx scripts/fixtures-lint.ts",
    "fixtures:record": "tsx scripts/record-fixtures.ts",
    "fixtures:verify-live": "tsx scripts/verify-fixtures-live.ts",
    "check": "npm run lint && npm run format:check && npm run typecheck && npm run build && npm test && npm run coverage && npm run fixtures:lint",
    "release:plan": "changeset status",
    "release:version": "changeset version",
    "release:publish": "changeset publish"
  },
  "devDependencies": {
    "@changesets/cli": "^2.27.1",
    "@changesets/config": "^3.0.0",
    "@types/node": "^22.10.2",
    "@typescript-eslint/eslint-plugin": "^8.18.0",
    "@typescript-eslint/parser": "^8.18.0",
    "c8": "^10.1.3",
    "eslint": "^9.17.0",
    "eslint-plugin-import": "^2.31.0",
    "prettier": "^3.4.2",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2"
  }
}
```

Notes:

- `typecheck` is `tsc -b tsconfig.json`. Because the projects are `composite`, `tsc -b` cannot be
  combined with `--noEmit`; type checking therefore happens as part of the build, and
  `npm run check` runs `typecheck` **before** `build` so that type errors are reported by the
  typecheck step and the subsequent `build` step is an incremental confirmation that the
  artifacts exist.
- The coverage thresholds are the ones fixed by §6 §2: lines ≥ 85 %, branches ≥ 75 %, functions
  ≥ 80 % overall (`coverage:all`), plus the stricter ≥ 90 % line threshold on
  `packages/core/src/mapping/**` and `packages/core/src/adapters/**` (`coverage:core`).
- `test:live` sets `GRB_LIVE=1` in the script for convenience; §6 §11.1 additionally requires the
  token env vars, and the live tests still skip when they are absent.

---

## 5. TypeScript configuration

### 5.1 Project references

The workspace is one **TypeScript solution** built by `tsc -b`:

- `tsconfig.base.json` — shared compiler options; **not** a buildable project (no `files`, no
  `include`).
- `tsconfig.json` (root) — the solution: `"files": []` and `"references"` to the four packages.
- `packages/*/tsconfig.json` — each `"composite": true`, with `"references"` to its dependencies.

Reference graph (mirrors I3):

```
core  ←  sdk
  ↑        ↑
  │        └──► cli
  └───────────► server
```

Root `tsconfig.json`:

```jsonc
{
  "files": [],
  "references": [
    { "path": "packages/core" },
    { "path": "packages/sdk" },
    { "path": "packages/cli" },
    { "path": "packages/server" }
  ]
}
```

`packages/core/tsconfig.json`:

```jsonc
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src/**/*.ts"]
}
```

`packages/sdk/tsconfig.json` (the pattern for `cli` and `server`):

```jsonc
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src/**/*.ts"],
  "references": [{ "path": "../core" }]
}
```

`packages/cli/tsconfig.json` is the same pattern as `sdk` plus `"compilerOptions": { "types":
["node"] }`; the CLI's `bin` is `"dist/index.js"` and the file starts with `#!/usr/bin/env node`,
preserved by the `postbuild` copy step (§8.2).

### 5.2 `tsconfig.base.json`

```jsonc
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"],

    "composite": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "incremental": true,

    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noImplicitReturns": true,
    "useUnknownInCatchVariables": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,

    "resolveJsonModule": true,
    "esModuleInterop": true
  }
}
```

Consequences that other sections rely on:

- `verbatimModuleSyntax: true` means type-only imports must use `import type`; this is what keeps
  the emitted ESM clean.
- `exactOptionalPropertyTypes: true` means an optional canonical field (§2) may not be assigned
  `undefined` explicitly — the model uses "absent" rather than "present and undefined".
- `noUncheckedIndexedAccess: true` is required by the mapping code, which indexes host DTO
  arrays.

### 5.3 ESM vs CJS — and why

**Decision: ESM only.** Every package's `package.json` carries `"type": "module"`; emitted files
use `.js` with ESM syntax; the compiler is `module: NodeNext`, which requires the `.js`/`.mjs`
extension in relative import specifiers.

Reasons, in order of weight:

1. **The runtime is already ESM-only in practice.** Node ≥ 20 supports ESM fully, `node:test` and
   `tsx` work identically for both, and there is no consumer inside this repo that needs CJS.
2. **No dual-package hazard.** Shipping both ESM and CJS copies of every package doubles the
   published surface, forces `exports` condition maps with `require` branches, and creates the
   classic "works in ESM, breaks in CJS" bug class. ESM-only removes it.
3. **`exports` maps stay honest.** A single `"exports"` map with only `"import"` conditions is
   unambiguous; TypeScript's `NodeNext` resolution then matches Node's runtime resolution exactly,
   so a wrong path fails at compile time.
4. **Top-level await is available** for the async fixtures bootstrap and for the server's
   graceful-shutdown wiring, without `async` IIFE wrappers.

Consequence and mitigation: a CommonJS consumer of the SDK must use `await import()` (dynamic
import) or run Node ≥ 22.12 where `require(esm)` is available. This is accepted for v1 and stated
in the package README.

### 5.4 `package.json` of a package (the `sdk` pattern)

```jsonc
{
  "name": "@git-remote-bridge/sdk",
  "version": "0.1.0",
  "type": "module",
  "license": "MIT",
  "engines": { "node": ">=20.11.0" },
  "files": ["dist", "README.md", "LICENSE"],
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    },
    "./package.json": "./package.json"
  },
  "publishConfig": { "access": "public" },
  "scripts": {
    "build": "tsc -b tsconfig.json",
    "test": "node --import tsx --test \"test/**/*.test.ts\""
  },
  "dependencies": {
    "@git-remote-bridge/core": "0.1.0"
  }
}
```

- Workspace-internal dependencies are declared as **exact versions** (`"0.1.0"`) so that
  `npm publish` never resolves a workspace dependency to a registry version by accident;
  Changesets rewrites them on release (§8.3).
- `files` is restricted to `dist` + docs: `src/`, `test/`, and `tsconfig*.json` are not published.
  The published tarball for `core` therefore contains only `dist/**`, which keeps the fixture
  corpus (which is test data, §6 §14.3) out of npm.
- `packages/cli/package.json` additionally has
  `"bin": { "grb": "./dist/index.js" }` (§3 A8) and a `postbuild` step that copies the shebang.

---

## 6. Lint, format, and test tooling

| Concern | Tool | Exact command | Scope |
|---|---|---|---|
| Lint | ESLint 9 (flat config `eslint.config.js`) + `typescript-eslint` v8 + `eslint-plugin-import` | `npm run lint` | whole repo (`eslint .`) |
| Format | Prettier 3 | `npm run format:check` / `npm run format` | whole repo; ESLint does **not** enforce formatting |
| Typecheck | TypeScript 5.7 (`tsc -b`) | `npm run typecheck` | solution of the four packages |
| Build | TypeScript 5.7 (`tsc -b`) | `npm run build` | solution of the four packages |
| Unit / adapter / contract / surface tests | `node:test` via `tsx` | `npm test` (or the per-layer scripts) | §6 §2 layers |
| Coverage | `c8` | `npm run coverage` | thresholds in §6 §2 |
| Fixtures | repo scripts | `npm run fixtures:lint` etc. | §6 §7 |

ESLint rules (flat config, decisive list):

- `@typescript-eslint/recommended` + `@typescript-eslint/recommended-type-checked`
  (type-aware linting, `parserOptions.projectService: true`).
- `@typescript-eslint/no-explicit-any: error`,
  `@typescript-eslint/consistent-type-imports: error` (matches `verbatimModuleSyntax`).
- `@typescript-eslint/no-floating-promises: error`,
  `no-misused-promises: error` (the CLI/server are async-heavy).
- `import/no-cycle: error`, `import/no-restricted-paths` zones enforcing §2's boundary rules
  (no `src/` → `test/`, no `core` → `sdk|cli|server`).
- `import/no-nodejs-modules: off` inside `packages/core/src/transport/` (it may use
  `node:http`, `node:crypto`); `off` is **not** granted to `core/src/model`, `core/src/mapping`,
  `core/src/config`, `core/src/provider` — those must stay platform-neutral.
- `no-console: error` in `packages/*/src`; the CLI prints through `packages/cli/src/output/`.

- Test runner details (fixed by §6 §2 and repeated here so a contributor can copy-paste):

- The test scripts use `tsx --test "<glob>"` (tsx expands the glob and forwards to
  `node:test`), so the same script body works unchanged on Node 20 and Node 22. The commands are:
  `tsx --test "packages/core/test/unit/**/*.test.ts"` etc.
- Assertions use `node:assert/strict`; no Jest/Vitest; no mocking framework (§6 §2).

---

## 7. Contributor quick-start (the acceptance path)

```sh
git clone git@github.com:zhu181/git-remote-bridge.git
cd git-remote-bridge
nvm use            # reads .nvmrc → Node 22.x
npm ci             # installs the whole workspace from package-lock.json
npm run check      # lint → format:check → typecheck → build → test → coverage → fixtures:lint
npm run build      # emit dist/ for all four packages
node packages/cli/dist/index.js --help   # the CLI, built locally
```

`npm run check` is the single command a new contributor needs; it needs no credentials and no
network access to any host API.

---

## 8. Release and publishing strategy

### 8.1 Model

Per ADR candidate H: the four packages are **published independently** under the
`@git-remote-bridge` scope, all with `"publishConfig": { "access": "public" }`. There is no
private/unpublished package in v1 (the SDK must be installable on its own).

Versioning: **0.x during v1** (`0.1.0` … `0.x.y`). Semver is honoured in the strict sense inside
`0.x`: a change that breaks a public type or behaviour bumps the minor (`0.1.0` → `0.2.0`), a
backwards-compatible addition bumps the patch.

### 8.2 Build before publish

`npm publish` runs against the compiled output, never against `src/`:

1. `npm run build` (`tsc -b`) — emits `dist/` with `.js`, `.d.ts`, `.d.ts.map`, `.js.map`.
2. `npm run build:clean && npm run build` for a release (no stale `dist/`).
3. The CLI's shebang is copied into `packages/cli/dist/index.js` by a `postbuild` script
   (`node scripts/copy-shebang.mjs`), and `packages/cli/dist/index.js` is made executable
   (`chmod +x`) on POSIX.
4. `npm pack --dry-run` per package (the `build` CI job) to confirm the tarball contains only
   `dist/`, `README.md`, `LICENSE`.

### 8.3 Changesets

Releases are prepared with **Changesets** (`@changesets/cli`), one `.changeset/*.md` file per
change, committed on the branch:

```md
---
'@git-remote-bridge/core': minor
'@git-remote-bridge/sdk': patch
---

Add capability matrix to the Provider surface.
```

- `npm run release:plan` = `changeset status` — prints which packages would be released.
- `npm run release:version` = `changeset version` — bumps versions, rewrites the workspace
  dependency ranges (exact versions, §5.4), and writes `CHANGELOG.md` files.
- `npm run release:publish` = `changeset publish` — publishes the bumped packages to npm in
  **dependency order** (`core` → `sdk` → `cli`/`server`) and creates one git tag per released
  package, `@git-remote-bridge/core@0.2.0`, `@git-remote-bridge/sdk@0.2.0`, etc. (no `v` prefix).

Dependency-range policy: workspace dependencies are **exact** (`"0.1.0"`), so a release of `core`
forces a release of every dependent package in the same Changesets run. The `release:verify`
script (`scripts/release-verify.ts`) fails the publish when a dependent package's range does not
match the freshly published `core` version.

### 8.4 Publishing credentials and provenance

- Publishing uses **npm trusted publishing** (OIDC) in CI: the `release.yml` workflow requests a
  short-lived token with `id-token: write` and `npm publish --provenance`. No long-lived npm
  token is stored in the repository.
- The 2FA-protected maintainer account is only used for the first publish of a new package
  (trusted-publishing bootstrap), not in CI.

### 8.5 Release checklist (manual, `release.yml` is triggered by a maintainer)

1. `npm ci && npm run check` on `main` — green.
2. `npm run release:plan` — review the version bumps.
3. `npm run release:version` — commit the version PR (`chore(release): v0.2.0`).
4. Tag the release commit with the product tag (`v0.2.0`); `verify` runs on the tag. The
   `CHANGELOG.md` of each package is the release note.
5. Publish: dispatch `release.yml` with `dry_run: false`, or push the product tag once the
   repository variable `NPM_PUBLISH_ENABLED` is `'true'` (§9.4). Verify with
   `npm view @git-remote-bridge/core version`.

### 8.6 Compatibility matrix

Because versions move independently, the README publishes the supported matrix:

| core | sdk | cli | server |
|---|---|---|---|
| `0.2.x` | `0.2.x` | `0.2.x` | `0.2.x` |

Rule: `sdk` `0.x.y` requires `core` exactly `0.x.y`; `cli`/`server` `0.x.y` require `sdk`
exactly `0.x.y`. The matrix is regenerated at release time by `scripts/release-verify.ts`.

---

## 9. CI

### 9.1 `.github/workflows/ci.yml` — on every push and pull request

Triggers: `push` to `main` and to feature branches; `pull_request` targeting `main`.

Global setup (all jobs):

```yaml
permissions:
  contents: read
jobs:
  <job>:
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        node: ['22', '20']
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
          cache: npm
      - run: npm ci
```

Job matrix and steps (job names are the ones fixed by §6 §13.1):

| Job | Node matrix | Steps | Secrets |
|---|---|---|---|
| `lint` | 22, 20 | `npm ci` → `npm run lint` → `npm run format:check` | none |
| `typecheck` | 22, 20 | `npm ci` → `npm run build` → `npm run typecheck` | none |
| `test` | 22, 20 | `npm ci` → `npm run test:unit` → `npm run test:adapter` → `npm run test:contract` → `npm run test:surface` | none |
| `coverage` | 22 | `npm ci` → `npm run coverage` | none |
| `fixtures` | 22 | `npm ci` → `npm run fixtures:lint` | none |
| `build` | 22, 20 | `npm ci` → `npm run build` → `npm pack --dry-run` per package | none |

- Node **22** is the primary version; **20** is the minimum-supported-version check. The `fixtures`
  and `coverage` jobs run on Node 22 only (faster, and the coverage threshold is measured on one
  version to avoid double counting).
- `npm ci` is used everywhere; the lockfile is never regenerated in CI. A `package-lock.json` out
  of sync with `package.json` fails the install job immediately.
- No job holds a token and no job reaches a host API (§6 §13.1).

### 9.2 `.github/workflows/live-smoke.yml` — schedule and manual

Fixed by §6 §13.2: `schedule` `17 3 * * *` and `23 5 * * 0`, plus `workflow_dispatch` with
inputs `host` (`github | gitlab | all`) and `update_fixtures` (`false` default). Steps:
`npm ci` → `npm run test:live` → `npm run fixtures:verify-live`. Secrets: `GRB_GITHUB_TOKEN`,
`GRB_GITLAB_TOKEN`, read-only, scoped to the fixture account. Failure opens a tracker issue
`Fixture drift: <host> <scenario>` and never blocks a pull request.

### 9.3 `.github/workflows/record-fixtures.yml` — manual only

Fixed by §6 §13.3: `workflow_dispatch` with `host` and `scenario` (or `all`). Steps: `npm ci` →
`npm run fixtures:record -- --host=<host> --scenario=<scenario>` → `npm run fixtures:lint` →
upload the changed fixture files as an artifact. It never commits.

### 9.4 `.github/workflows/release.yml` — verify on a tag, manual publish

Triggers: `workflow_dispatch` (input `dry_run: true|false`) and `push` to product tags `v*`. The
per-package tags `@git-remote-bridge/<package>@<version>` that `changeset publish` creates (§8.3)
do **not** trigger the workflow — nothing can publish them before they exist (issue #31).

Jobs:

- `verify` (Node 22 and 24): `npm ci` → `npm run check` → `npm run release:verify`. It runs on
  every `v*` tag push and on every dispatch.
- `publish` (Node 22, `needs: verify`): runs after `verify` and stops before publishing unless a
  publish is explicitly asked for. On a dispatch it publishes only with `dry_run: false`; on a
  `v*` tag push it publishes only when the repository variable `NPM_PUBLISH_ENABLED` is `'true'`
  (otherwise it stops after the plan and dependency-range check).

Steps of `publish`:

1. `actions/checkout@v4` with `fetch-depth: 0`.
2. `actions/setup-node@v4` with `node-version: 22` and `registry-url: https://registry.npmjs.org`.
3. `npm ci`.
4. `npm run check`.
5. `npm run release:plan` — print the plan.
6. `npm run release:verify` — check the dependency ranges and the README matrix.
7. If a dispatch has `dry_run` true, or a tag push has `NPM_PUBLISH_ENABLED != 'true'`: stop
   (exit 0).
8. `npm run release:publish` — `changeset publish`, when publishing.
9. `npm publish --provenance --access public` is executed by `changeset publish` through npm
   trusted publishing; the job has `id-token: write` and `contents: read`.

The release workflow is the **only** workflow with publish permissions.

### 9.5 Branch protection (the required status checks)

`main` requires these checks to be green: `lint (22)`, `lint (20)`, `typecheck (22)`,
`typecheck (20)`, `test (22)`, `test (20)`, `coverage (22)`, `fixtures (22)`, `build (22)`,
`build (20)`.

---

## 10. Assumptions

1. **The package scope is `@git-remote-bridge`.** No scope was fixed in an earlier section;
   `@git-remote-bridge/core` … `@git-remote-bridge/server` is chosen here because the repository
   and the binary (`grb`) already use the name. The scope must be created on npmjs.com before the
   first publish.
2. **npm, not pnpm.** Rationale in §3.
3. **Node 22 for development, Node ≥ 20.11 supported.** Consistent with §6 §13.1's matrix
   (`22`, `20`) and with §5 §14's "Node.js ≥ 20 with global `fetch`".
4. **ESM only.** Rationale in §5.3; the cost is that CommonJS consumers must use dynamic import.
5. **Changesets** for versioning. The alternative — a hand-run `npm version` + `npm publish` per
   package — is rejected because it makes coordinated version bumps error-prone.
6. **npm trusted publishing (OIDC)** for CI publishing. If npm's trusted publishing is unavailable
   to the maintainer at release time, the fallback is a short-lived automation token stored as a
   repository secret; the workflow step is the same.
7. **Exact workspace dependency versions.** This makes independent publishing safe (a dependent
   package can never resolve a stale `core` from the registry) at the cost of requiring a
   coordinated release of dependents.
8. **`tsx` is a devDependency, not a runtime dependency.** It is used to run TypeScript directly
   in tests and in the repo scripts; the published packages contain plain JS.
9. **The `typecheck` script is `tsc -b`** because composite projects forbid `--noEmit`; the type
   check therefore happens as part of the build, and `npm run check` runs `typecheck` before
   `build`. §4 states the exact script bodies.
10. **The `test:*` scripts use `tsx --test`** so that glob expansion is identical on Node 20 and
    Node 22. §6 §13.4 names the scripts; this section fixes their bodies.

---

## 11. Open points for other tickets

- The exact error classes, CLI exit codes, and HTTP statuses (issue #10) do not affect the tree
  or the CI; they live in `packages/core/src/errors/`.
- The CLI command surface (issue #9) fixes the files under `packages/cli/src/commands/`; the
  directory names here are placeholders for that list, not a competing naming.
- The implementation plan (issue #12) sequences the work; this section's CI jobs are the v1
  milestone gates.
