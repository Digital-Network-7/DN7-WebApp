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
build_project DN7-Server 8b4ef8679cfb3eb5e04516d0105a3302a3fad7572fe24682f55c46ff41ded35b --bin dn7-server
build_project DN7-Agent ab2e3e0d09df3821b64d8127bde13212c9a23f3f83a2cca97487c631ad215b16 -p dn7-agent-local --bins --examples
printf 'DN7_AGENT_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
build_project DN7-Relay 3204e981e131dc6f0ebc8a7853899dcaf58fc3c881f913dacbca949f03faf1d5 -p dn7-relay -p dn7-relay-lab --bins
printf 'DN7_RELAY_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_LIVE_SERVER=%s/debug/dn7-server\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_INTEGRATED_FIXTURE=%s/DN7-Relay/tools/lab/integrated.py\n' "$stack" >>"$GITHUB_ENV"
