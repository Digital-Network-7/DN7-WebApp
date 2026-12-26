#!/bin/sh
# Keep application errors, terminal content, Playwright diagnostics and
# fixture credentials out of public job logs. Report only the failed suite.
set -eu
export CI=true
# e2e:live uses Vite preview from dist. This job has its own checkout, and
# the isolated SSH and SFTP bundles are built in separate temporary trees.
npm run build
test -s dist/index.html
run_suite() {
    printf 'Testing %s using %s\n' "$1" "$2"
    if ! DN7_BROWSER="$2" npm run "$1" >/dev/null 2>&1; then
        printf 'Failed %s using %s. Use the isolated local workflow in the README for diagnostics.\n' "$1" "$2" >&2
        exit 1
    fi
}
run_suite e2e:live chromium
run_suite e2e:live firefox
run_suite e2e:enrollment chromium
run_suite e2e:enrollment firefox
# The first installation always runs without metrics. Only the disposable
# Linux CI runner opts into the second installation's real measurements.
export DN7_ROUTE_RELAY="$DN7_RELAY_BIN_DIR/dn7-relay"
export DN7_TEST_NETWORKS=1
run_suite e2e:agent chromium
run_suite e2e:agent firefox
unset DN7_ROUTE_RELAY DN7_TEST_NETWORKS
run_suite e2e:workspace chromium
run_suite e2e:tabs chromium
run_suite e2e:tabs firefox
run_suite e2e:snippets chromium
run_suite e2e:snippets firefox
run_suite e2e:files-live chromium
run_suite e2e:files-live firefox
run_suite e2e:usage chromium
run_suite e2e:usage firefox

run_suite e2e:host-keys chromium
run_suite e2e:host-keys firefox

run_suite e2e:logins chromium
run_suite e2e:logins firefox
