#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
NODE="${NODE:-$(command -v node || true)}"
[ -n "$NODE" ] || { printf 'Node.js 20 or newer is required for tests.\n' >&2; exit 69; }

for script in "$ROOT"/engine/scripts/*.sh "$ROOT"/scripts/*.sh; do
  /bin/bash -n "$script"
done

for script in "$ROOT"/engine/scripts/*.mjs "$ROOT"/engine/assets/*.js; do
  "$NODE" --check "$script" >/dev/null
done

if /usr/bin/grep -F -q 'html.ai-themestore body::before' \
  "$ROOT/engine/assets/ai-themestore.css"; then
  printf 'Theme CSS must not reintroduce the global tiled dot matrix.\n' >&2
  exit 1
fi

/usr/bin/grep -F -q '.ai-themestore-composer-surface > [data-composer-layout]' \
  "$ROOT/engine/assets/ai-themestore.css" || {
  printf 'Theme CSS must clear the opaque Codex semantic composer body.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'metric.nativeLayersClear' "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must reject opaque native layers inside the composer.\n' >&2
  exit 1
}
/usr/bin/grep -F -q '[class~="bg-gradient-to-t"][class~="from-surface"]' \
  "$ROOT/engine/assets/ai-themestore.css" || {
  printf 'Task coverage must remove every Codex 26.810 composer footer gradient variant.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'gradientSurfaces: taskGradientMetrics' \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must inspect native sticky gradient geometry.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'ai-themestore-home-top-fade' \
  "$ROOT/engine/assets/renderer-inject.js" || {
  printf 'Renderer must identify the Codex 26.810 Home top fade.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'result.homeTopFadeCoverage.pass' \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must reject the native dark Home top fade.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'ai-themestore-project-utility' \
  "$ROOT/engine/assets/renderer-inject.js" || {
  printf 'Renderer must mark the modern project utility surface.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'projectUtility.surface.pass' \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must enforce project utility surface parity.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'SHELL_MAIN_COVERAGE_EXPRESSION' \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must enforce transparent Home and task main surfaces.\n' >&2
  exit 1
}
/usr/bin/grep -F -q 'result.hero.y - result.homeBox.y <= 2' \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must reject the modern Home top spacer regression.\n' >&2
  exit 1
}
/usr/bin/grep -F -q '[class~="bg-surface"]' \
  "$ROOT/engine/assets/ai-themestore.css" || {
  printf 'Right panel coverage must neutralize the Codex 26.818 native surface token.\n' >&2
  exit 1
}
/usr/bin/grep -F -q "'.bg-token-main-surface-primary, .bg-surface'" \
  "$ROOT/engine/scripts/injector.mjs" || {
  printf 'Live verification must inspect legacy and Codex 26.818 right-panel surfaces.\n' >&2
  exit 1
}
/usr/bin/grep -F -q '[class~="border-l"][class~="border-default"]' \
  "$ROOT/engine/assets/ai-themestore.css" || {
  printf 'Right panel coverage must remove the Codex 26.818 native divider.\n' >&2
  exit 1
}

"$NODE" -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const root = process.argv[1];
  for (const id of fs.readdirSync(root)) {
    const directory = path.join(root, id);
    const metadata = JSON.parse(fs.readFileSync(path.join(directory, "theme.json"), "utf8"));
    if (metadata.id !== id) throw new Error(`Theme id mismatch: ${id}`);
    for (const key of ["hero", "taskBackground"]) {
      const file = metadata.assets?.[key];
      if (!file || path.basename(file) !== file || !fs.existsSync(path.join(directory, file))) {
        throw new Error(`Invalid ${key} for ${id}`);
      }
    }
  }
' "$ROOT/themes"

for test_file in \
  codex-shell-probe.test.mjs \
  recovery-attempts.test.mjs \
  state-store.test.mjs \
  theme-transaction.test.mjs \
  theme-route-gate.test.mjs \
  home-layout-matrix-gate.test.mjs \
  runtime-health.test.mjs; do
  "$NODE" "$SCRIPT_DIR/$test_file"
done

if /usr/bin/grep -R -E -n \
  '(Firebase|GoogleService-Info|fast-ai|/home/hackergene|/api/device/|device-identity-v1|production\.env|staging\.env)' \
  "$ROOT/Sources" "$ROOT/engine" "$ROOT/scripts" "$ROOT/themes"; then
  printf 'Production-only marker found in open-source project.\n' >&2
  exit 1
fi

if /usr/bin/grep -R -i -n \
  --exclude='*.png' --exclude='*.avif' --exclude='*.icns' \
  'comm''unity' \
  "$ROOT/AGENTS.md" "$ROOT/CHANGELOG.md" "$ROOT/CONTRIBUTING.md" \
  "$ROOT/NOTICE.md" "$ROOT/README.md" "$ROOT/README.zh-CN.md" \
  "$ROOT/Resources" "$ROOT/SECURITY.md" "$ROOT/Sources" "$ROOT/docs" \
  "$ROOT/scripts" "$ROOT/themes"; then
  printf 'Legacy edition branding found in AI ThemeStore.\n' >&2
  exit 1
fi

"$ROOT/scripts/build-app.sh"
/usr/bin/codesign --verify --deep --strict "$ROOT/dist/AI ThemeStore.app"
printf 'AI ThemeStore tests passed.\n'
