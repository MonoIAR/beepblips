# @monoiar/beepblips-ext

**Placeholder.** This package is intentionally empty: it reserves the second
slot in the workspace until its design is decided.

## Starting it

1. Rename this directory and the `name` field in `package.json` to the real
   package name.
2. Drop `"private": true` when the package is ready to be published.
3. Add the source (`src/`), an `exports` map, and a `test/` directory. The root
   scripts pick them up automatically: `npm test`, `npm run build`, and
   `npm run check` fan out to every workspace.
4. Add the package to the table in the repository README.
5. When it should ship, add a `npm publish --workspace <name>` step to
   `.github/workflows/publish.yml`; today that workflow publishes
   `@monoiar/beepblips` only.
