#!/bin/sh
# Build only the reviewed public repositories, using their own toolchain,
# Core revision and Cargo.lock. Output paths point exclusively into RUNNER_TEMP.
set -eu
umask 077
: "${RUNNER_TEMP:?GitHub runner temporary directory is required}"
: "${GITHUB_ENV:?GitHub step environment file is required}"
stack=$(mktemp -d "$RUNNER_TEMP/dn7-stack.XXXXXXXX")
export CARGO_TARGET_DIR="$stack/target"
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0
export GIT_TERMINAL_PROMPT=0
build_project() (
    project=$1
    revision=$2
    shift 2
    git init --quiet --object-format=sha256 "$stack/$project"
    cd "$stack/$project"
    git fetch --quiet --depth=1 --no-tags "https://github.com/Digital-Network-7/$project.git" "$revision"
    test "$(git rev-parse --verify FETCH_HEAD)" = "$revision"
    git checkout --quiet --detach "$revision"
    sh scripts/core.sh prepare
    cargo fetch --locked
    sh scripts/core.sh check
    cargo build --frozen "$@"
)
build_project DN7-Server e0f1e60fdc948e1be864a25cca5ff754168afe3d9be9876377447b62c17b31cb --bin dn7-server
build_project DN7-Agent c7a2f1a148c1937f78d016bf525dc566db662bbba60a36ce312a4fb91e34a1d2 -p dn7-agent-local --bins --examples
printf 'DN7_AGENT_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
build_project DN7-Relay b6db3269db73144d6521ac4acbdd64bf14256d31a1af63d49c977cce4c191674 -p dn7-relay -p dn7-relay-lab --bins
printf 'DN7_RELAY_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_LIVE_SERVER=%s/debug/dn7-server\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_INTEGRATED_FIXTURE=%s/DN7-Relay/tools/lab/integrated.py\n' "$stack" >>"$GITHUB_ENV"
