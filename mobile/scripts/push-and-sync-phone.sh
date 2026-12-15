#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Lucifer Omniverse — Direct-to-Phone Update & Deploy Workflow
# ==============================================================================
# Safely tests, commits (if staged/modified), pushes to origin/main,
# redeploys Google Apps Script via clasp when apps_script/ changes,
# monitors GitHub Pages OTA & Android APK CI builds, installs APK via `adb -r`
# when native code changes (preserving credentials), and restarts the app on
# the connected Redmagic phone (912521010039).
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$MOBILE_DIR/.." && pwd)"

ADB_BIN="${ADB_BIN:-$HOME/Android/Sdk/platform-tools/adb}"
if [[ ! -x "$ADB_BIN" ]]; then
  ADB_BIN="$(command -v adb || true)"
fi

TARGET_SERIAL="${ADB_SERIAL:-912521010039}"
PACKAGE_ID="com.lucifer.omniverse"
DEPLOYMENT_ID="${APPS_SCRIPT_DEPLOYMENT_ID:-AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg}"
PAGES_URL="${PAGES_URL:-https://lucifertheking9420.github.io/lucifer_omniverse/}"
REPO_SLUG="${GITHUB_REPO:-lucifertheking9420/lucifer_omniverse}"

COMMIT_MSG=""
SKIP_TESTS=0
FORCE_APK=0
FORCE_CLASP=0
REINSTALL_ON_MISMATCH=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: mobile/scripts/push-and-sync-phone.sh [options]

Options:
  -m, --message <msg>         Commit tracked changes with <msg> before pushing
      --skip-tests            Skip pre-push JS/Python checks
      --force-apk             Download & install APK even if only web files changed
      --force-clasp           Push & redeploy Apps Script even if apps_script/ unchanged
      --reinstall-on-mismatch Allow uninstall+install if APK debug signature differs (wipes local app data)
      --dry-run               Print detected changes and steps without pushing/deploying
  -h, --help                  Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -m|--message)
      COMMIT_MSG="${2:-}"
      shift 2
      ;;
    --skip-tests)
      SKIP_TESTS=1
      shift
      ;;
    --force-apk)
      FORCE_APK=1
      shift
      ;;
    --force-clasp)
      FORCE_CLASP=1
      shift
      ;;
    --reinstall-on-mismatch)
      REINSTALL_ON_MISMATCH=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

cd "$ROOT_DIR"

echo "==> [1/6] Checking git & device state..."
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  echo "Error: Current branch is '$BRANCH'. Switch to 'main' before deploying." >&2
  exit 1
fi

# Sync mobile/www/index.html if apps_script/Index.html or sync-web.mjs changed
if ! git diff --quiet -- apps_script/Index.html mobile/scripts/sync-web.mjs || ! git diff --cached --quiet -- apps_script/Index.html mobile/scripts/sync-web.mjs; then
  echo "==> Syncing mobile/www/index.html from apps_script/Index.html..."
  node "$MOBILE_DIR/scripts/sync-web.mjs"
fi

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  echo "==> [2/6] Running verification checks (node --check, node --test, pytest, ruff)..."
  node --check "$MOBILE_DIR/www/mobile-bridge.js"
  node --check "$MOBILE_DIR/scripts/sync-web.mjs"
  node --check "$ROOT_DIR/cloudflare_worker/proxy.js"
  node --test "$ROOT_DIR"/tests/*.mjs
  if [[ -x "$ROOT_DIR/backend/.venv/bin/pytest" ]]; then
    (cd "$ROOT_DIR/backend" && .venv/bin/pytest -q && .venv/bin/ruff check .)
  else
    echo "Warning: backend/.venv not found; skipping Python checks." >&2
  fi
else
  echo "==> [2/6] Skipping tests (--skip-tests)."
fi

git fetch origin main --quiet || true
REMOTE_MAIN_BEFORE="$(git rev-parse origin/main 2>/dev/null || echo "")"

# Commit staged or modified tracked files when -m is given
HAS_TRACKED_CHANGES=0
if ! git diff --quiet || ! git diff --cached --quiet; then
  HAS_TRACKED_CHANGES=1
fi

if [[ "$HAS_TRACKED_CHANGES" -eq 1 ]]; then
  if [[ -z "$COMMIT_MSG" ]]; then
    echo "Error: Tracked changes present. Stage/commit them or pass -m \"your commit message\"." >&2
    git status -s
    exit 1
  fi
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] Would stage tracked updates and commit: $COMMIT_MSG"
  else
    git add -u
    git commit -m "$COMMIT_MSG"
  fi
fi

HEAD_SHA="$(git rev-parse HEAD)"
DIFF_BASE="${REMOTE_MAIN_BEFORE:-HEAD~1}"
if [[ "$DIFF_BASE" == "$HEAD_SHA" ]]; then
  DIFF_BASE="HEAD~1"
fi
CHANGED_FILES="$(git diff --name-only "$DIFF_BASE" "$HEAD_SHA" 2>/dev/null || true)"

CHANGED_BACKEND=0
CHANGED_WEB=0
CHANGED_NATIVE=0

while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in
    apps_script/Code.gs|apps_script/appsscript.json)
      CHANGED_BACKEND=1
      ;;
    apps_script/Index.html)
      CHANGED_BACKEND=1
      CHANGED_WEB=1
      ;;
    mobile/www/*|mobile/scripts/sync-web.mjs|.github/workflows/deploy-web.yml)
      CHANGED_WEB=1
      ;;
    mobile/android/*|mobile/capacitor.config.json|mobile/package.json|mobile/package-lock.json|.github/workflows/build-android-apk.yml)
      CHANGED_NATIVE=1
      ;;
  esac
done <<< "$CHANGED_FILES"

[[ "$FORCE_CLASP" -eq 1 ]] && CHANGED_BACKEND=1
[[ "$FORCE_APK" -eq 1 ]] && CHANGED_NATIVE=1

echo "==> Detected scope (${DIFF_BASE:0:7}..${HEAD_SHA:0:7}):"
echo "    - Apps Script backend: $CHANGED_BACKEND"
echo "    - Live GitHub Pages UI: $CHANGED_WEB"
echo "    - Native Android APK:   $CHANGED_NATIVE"

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] Exiting cleanly before push/deploy."
  exit 0
fi

echo "==> [3/6] Pushing main to origin..."
git push origin main

if [[ "$CHANGED_BACKEND" -eq 1 ]]; then
  echo "==> [4/6] Deploying Apps Script via clasp..."
  CLASP_BIN="$(command -v clasp || echo "$HOME/.nvm/versions/node/$(node -v)/bin/clasp")"
  CLASP_JSON="$ROOT_DIR/backup/clasp_20261210/.clasp.json"
  if [[ ! -x "$CLASP_BIN" ]]; then
    echo "Error: clasp binary not found. Install @google/clasp or add it to PATH." >&2
    exit 1
  fi
  if [[ ! -f "$CLASP_JSON" ]]; then
    echo "Error: Missing .clasp.json at $CLASP_JSON." >&2
    exit 1
  fi
  STAGE_DIR="$(mktemp -d)"
  trap 'rm -rf "$STAGE_DIR"' EXIT
  cp "$CLASP_JSON" "$STAGE_DIR/.clasp.json"
  cp "$ROOT_DIR/apps_script/Code.gs" "$STAGE_DIR/Code.gs"
  cp "$ROOT_DIR/apps_script/Index.html" "$STAGE_DIR/Index.html"
  cp "$ROOT_DIR/apps_script/appsscript.json" "$STAGE_DIR/appsscript.json"
  (
    cd "$STAGE_DIR"
    "$CLASP_BIN" push --force
    "$CLASP_BIN" update-deployment "$DEPLOYMENT_ID" -d "Automated deploy ${HEAD_SHA:0:7}"
  )
else
  echo "==> [4/6] No Apps Script changes; skipping clasp."
fi

wait_for_workflow_run() {
  local wf_name="$1"
  local sha="$2"
  local run_id=""
  for _attempt in $(seq 1 20); do
    run_id="$(gh run list --repo "$REPO_SLUG" --workflow "$wf_name" --limit 5 --json databaseId,headSha -q ".[] | select(.headSha==\"$sha\") | .databaseId" | head -n 1 || true)"
    if [[ -n "$run_id" ]]; then
      break
    fi
    sleep 2
  done
  if [[ -z "$run_id" ]]; then
    echo "Warning: Could not find '$wf_name' run for commit ${sha:0:7}." >&2
    return 1
  fi
  echo "    Watching '$wf_name' run $run_id..." >&2
  gh run watch "$run_id" --repo "$REPO_SLUG" --exit-status >&2
  echo "$run_id"
}

if [[ "$CHANGED_WEB" -eq 1 ]]; then
  echo "==> [5/6] Waiting for GitHub Pages OTA deployment..."
  wait_for_workflow_run "Deploy Live Web UI (GitHub Pages)" "$HEAD_SHA" >/dev/null
  HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$PAGES_URL" || true)"
  echo "    Live Pages URL $PAGES_URL -> HTTP $HTTP_CODE"
fi

if [[ "$CHANGED_NATIVE" -eq 1 ]]; then
  echo "==> [5/6] Waiting for Build Android APK workflow..."
  APK_RUN_ID="$(wait_for_workflow_run "Build Android APK" "$HEAD_SHA" | tail -n 1)"
  APK_DL_DIR="$(mktemp -d)"
  gh run download "$APK_RUN_ID" --repo "$REPO_SLUG" -n lucifer-omniverse-apk -D "$APK_DL_DIR"
  cp "$APK_DL_DIR/lucifer-omniverse.apk" "$ROOT_DIR/lucifer-omniverse.apk"
  rm -rf "$APK_DL_DIR"
  ls -lh "$ROOT_DIR/lucifer-omniverse.apk"
fi

echo "==> [6/6] Syncing connected phone via adb..."
if [[ -z "$ADB_BIN" || ! -x "$ADB_BIN" ]]; then
  echo "Warning: adb not found; skipping direct phone sync."
  exit 0
fi

DEVICE_SERIAL=""
if "$ADB_BIN" devices | awk 'NR>1 && $2=="device"{print $1}' | grep -qx "$TARGET_SERIAL"; then
  DEVICE_SERIAL="$TARGET_SERIAL"
else
  DEVICE_SERIAL="$("$ADB_BIN" devices | awk 'NR>1 && $2=="device"{print $1; exit}')"
fi

if [[ -z "$DEVICE_SERIAL" ]]; then
  echo "No connected Android device found via adb. Push & CI deployments finished cleanly."
  exit 0
fi

echo "    Target phone: $DEVICE_SERIAL"

if [[ "$CHANGED_NATIVE" -eq 1 ]]; then
  set +e
  INSTALL_OUT="$("$ADB_BIN" -s "$DEVICE_SERIAL" install -r "$ROOT_DIR/lucifer-omniverse.apk" 2>&1)"
  INSTALL_RC=$?
  set -e
  echo "$INSTALL_OUT"
  if [[ "$INSTALL_RC" -ne 0 ]]; then
    if echo "$INSTALL_OUT" | grep -q "INSTALL_FAILED_UPDATE_INCOMPATIBLE"; then
      if [[ "$REINSTALL_ON_MISMATCH" -eq 1 ]]; then
        echo "Warning: Signature mismatch detected and --reinstall-on-mismatch enabled. Reinstalling cleanly..."
        "$ADB_BIN" -s "$DEVICE_SERIAL" uninstall "$PACKAGE_ID" || true
        "$ADB_BIN" -s "$DEVICE_SERIAL" install "$ROOT_DIR/lucifer-omniverse.apk"
      else
        echo "Refusing automatic uninstall to preserve your saved credentials." >&2
        echo "Run once with --reinstall-on-mismatch if switching from an older debug keystore." >&2
        exit 1
      fi
    else
      exit "$INSTALL_RC"
    fi
  fi
fi

# Restart app cleanly so live GitHub Pages OTA UI reloads without clearing app data/credentials
"$ADB_BIN" -s "$DEVICE_SERIAL" shell am force-stop "$PACKAGE_ID"
"$ADB_BIN" -s "$DEVICE_SERIAL" shell monkey -p "$PACKAGE_ID" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || \
  "$ADB_BIN" -s "$DEVICE_SERIAL" shell am start -n "$PACKAGE_ID/.MainActivity" >/dev/null 2>&1
echo "✓ Phone ($DEVICE_SERIAL) updated and relaunched with all saved credentials preserved."
