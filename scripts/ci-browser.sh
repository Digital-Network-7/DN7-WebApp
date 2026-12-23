#!/bin/sh
# Keep application errors, terminal content, Playwright diagnostics and
# fixture credentials out of public job logs. Report only the failed suite.
set -eu
export CI=true
run_suite() {
    printf 'Testing %s using %s\n' "$1" "$2"
    if ! DN7_BROWSER="$2" npm run "$1" >/dev/null 2>&1; then
        printf 'Failed %s using %s. Use the isolated local workflow in the README for diagnostics.\n' "$1" "$2" >&2
        exit 1
    fi
}
run_suite e2e:live chromium
run_suite e2e:live firefox
run_suite e2e:workspace chromium
run_suite e2e:snippets chromium
run_suite e2e:snippets firefox
run_suite e2e:files-live chromium
run_suite e2e:files-live firefox
