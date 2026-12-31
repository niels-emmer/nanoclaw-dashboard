# Third-Party Ledger

Record every external dependency here with license info and notes on local modifications.

| Component | Version | License | Purpose | Local Changes |
|-----------|---------|---------|---------|---------------|
| FastAPI | 0.168.5 | MIT | Backend HTTP/WebSocket framework | None |
| Uvicorn | 0.58.0 | BSD-3-Clause | ASGI server for FastAPI app + dev reload | None |
| pydantic-settings | 2.16.4 | MIT | Environment-driven configuration | None |
| structlog | 26.1.0 | Apache-2.0 / MIT | Structured JSON logging (stderr) | None |
| python-dotenv | 1.2.4 | BSD-3-Clause | Parse .env files | None |
| pytest | 9.2.0 | MIT | Backend test framework | None |
| httpx | 0.29.0 | BSD-3-Clause | HTTP client for tests | None |
| pytest-asyncio | 1.5.0 | Apache-2.0 | Asyncio support for pytest | None |
| React / React DOM | 19.3.1 | MIT | Frontend UI library | None |
| Vite | 8.4.6 | MIT | Frontend dev server / build tool | None |
| Tailwind CSS | 4.3.5 | MIT | Utility-first CSS framework + design tokens | None |
| @tailwindcss/vite | 4.3.5 | MIT | Tailwind Vite integration plugin | None |
| shadcn/ui (component patterns) | copied source | MIT | UI primitives/layout blocks in `frontend/src/components/ui` | Local copies adapted to the repo's theme tokens |
| Radix UI primitives (`@radix-ui/react-dialog`, `progress`, `scroll-area`, `separator`, `slot`, `tabs`, `tooltip`) | dialog 1.3.8 · progress 1.2.7 · scroll-area 1.4.7 · separator 1.2.6 · slot 1.5.6 · tabs 1.2.8 · tooltip 1.5.3 | MIT | Accessible dialog/sheet/tabs/tooltip/progress primitives | None |
| class-variance-authority | 0.7.1 | Apache-2.0 | Variant styling for UI components | None |
| clsx | 2.1.1 | MIT | Conditional class names | None |
| tailwind-merge | 3.7.3 | MIT | Merge Tailwind classes safely | None |
| tw-animate-css | 1.5.0 | MIT | Tailwind animation utilities for shadcn components | None |
| lucide-react | 1.96.0 | ISC | Icon library | None |
| @fontsource-variable/geist | 6.0.2 | OFL-1.1 | Self-hosted Geist Sans variable font | Bundled by Vite (no CDN) |
| @fontsource-variable/geist-mono | 6.0.2 | OFL-1.1 | Self-hosted Geist Mono variable font | Bundled by Vite (no CDN) |
| oxlint | 1.99.0 | MIT | JavaScript / TypeScript linter | None |
| TypeScript | 7.1.2 | Apache-2.0 | Static type checker | None |
| @types/node | 26.6.12 | MIT | Node.js type definitions | None |
| @types/react | 19.3.4 | MIT | React type definitions | None |
| @types/react-dom | 19.3.0 | MIT | React DOM type definitions | None |
| @vitejs/plugin-react | 6.4.0 | MIT | Vite React plugin for Fast Refresh | None |
| vitest | 5.1.2 | MIT | Frontend test runner | None |
| jsdom | 31.3.0 | MIT | DOM environment for component tests (requires Node ^22.22.2 or ≥24.15; project pins Node 22.23.2) | None |
| undici | 8.14.1 | MIT | HTTP client used internally by jsdom (transitive) | None |
| source-map-js | 1.3.0 | BSD-3-Clause | Source map consumer in Vite/PostCSS pipeline (transitive) | None |
| @testing-library/react | 16.3.3 | MIT | React component testing utilities | None |
| @testing-library/jest-dom | 8.0.0 | MIT | DOM matchers for Vitest | None |

Notes:
- `orjson` was removed in the 2026-12-31 refresh: it was unused by application
  code and had open `pip-audit` advisories with no fixed release.
- No runtime dependency is loaded from a CDN; fonts are self-hosted via
  `@fontsource-variable/*`.
- Pin exact backend versions in `backend/requirements.txt`; frontend uses
  caret ranges with a committed `package-lock.json` (`npm install --package-lock`).

Guidance:
- Add an entry the moment you introduce a dependency (backend or frontend).
- Cite authoritative source links when the dependency impacts security or protocol behavior.
- If you fork or patch a dependency, describe the delta and rationale.
