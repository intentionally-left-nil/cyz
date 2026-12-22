# cyz

The cyz frontend: a static, client-side React 19 + TypeScript SPA built with Rsbuild and Tailwind CSS v4.

## Where to look

| If you are...                                      | Read                           |
| -------------------------------------------------- | ------------------------------ |
| Understanding stack choices, routing, or styling   | [docs/stack.md](docs/stack.md) |
| Looking up scripts, layout, CI jobs, or deployment | [README.md](README.md)         |

## Commands

| Command               | Purpose                                                                             |
| --------------------- | ----------------------------------------------------------------------------------- |
| `pnpm dev`            | Run locally with Fast Refresh HMR                                                   |
| `pnpm run lint`       | Biome lint, format, and import-order check (`pnpm run lint:fix` to auto-fix)        |
| `pnpm run typecheck`  | TypeScript type check (`tsc --noEmit`)                                              |
| `pnpm run coverage`   | Run Rstest suite with Istanbul coverage (must stay at 100%)                         |
| `pnpm run check`      | Pre-commit gate: `lint`, `typecheck`, `coverage`                                    |
| `pnpm run ci`         | Full CI gate: `check` + production `build` (note: use `pnpm run ci`, not `pnpm ci`) |
| `pnpm run cf-preview` | Preview built `dist/` locally via `wrangler dev`                                    |
| `pnpm run deploy`     | Deploy built `dist/` via `wrangler deploy`                                          |

## Key Conventions

- **100% coverage**: `rstest.config.ts` enforces 100% statements, branches, functions, and lines across `src/` (excluding `src/index.tsx` and `src/env.d.ts`).
- **Injectable clients/helpers**: Helpers in `src/lib/` accept dependencies (such as storage or `fetchFn`) for deterministic unit tests.
- **No flash of wrong theme**: `src/index.html` runs an inline bootstrap script mirroring `src/lib/theme.ts` (`cyz-theme`). Keep them in sync.
- **Semantic tokens**: Use CSS variables from `src/index.css` (`bg-background`, `text-foreground`, `text-muted-foreground`, etc.) rather than hardcoded light-only or dark-only colors.
