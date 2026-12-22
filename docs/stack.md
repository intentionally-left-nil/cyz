# Frontend stack

The cyz frontend is a static, client-side bundle following the same stack and
devops structure as `susu_landing`. There is no server rendering and no server
code here. The build output is `dist/`, served as static assets via Cloudflare
Workers Assets (`wrangler.jsonc`) or S3/R2.

## Choices

| Concern            | Choice                                                                              |
| ------------------ | ----------------------------------------------------------------------------------- |
| UI framework       | React 19 (client-only SPA)                                                          |
| Components         | shadcn/ui (`new-york`) + Radix + `lucide-react`                                     |
| Styling            | Tailwind CSS v4 with semantic CSS variables and `.dark` class strategy              |
| Build / dev server | Rsbuild 2 (`@rsbuild/core`, `@rsbuild/plugin-react`, `@rsbuild/plugin-tailwindcss`) |
| Language           | TypeScript (`tsx`); type-check with `tsc --noEmit`, Rsbuild only transpiles         |
| Routing            | React Router 8, data mode (`createBrowserRouter` / `createMemoryRouter`)            |
| Testing / coverage | Rstest, happy-dom, Testing Library, Istanbul coverage (100% threshold)              |
| Lint / format      | Biome (lint, format, import sorting)                                                |
| Deployment         | Wrangler (`wrangler.jsonc`, Workers Assets with SPA fallback)                       |
| Package manager    | pnpm                                                                                |

## Deployment shape

- `rsbuild build` writes `dist/` with content-hashed assets under `static/` and
  an unhashed `index.html`.
- `wrangler.jsonc` serves `dist/` with `not_found_handling:
  "single-page-application"`.
- For S3/R2 or CDN hosting, upload `static/*` with `Cache-Control: public,
  max-age=31536000, immutable` and `index.html` with `no-cache`, with SPA
  fallback for non-asset routes.
