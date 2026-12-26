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
build_project DN7-Server 3613bdb2d304ef0331040229160831ab0a23b9d6f9f876c30cd27cbd5e27f424 --bin dn7-server
build_project DN7-Agent 0bf0c0371cb1478f677af5f162cbe18f919eb4ba8cf2fd2636d67d236c4b3370 -p dn7-agent-local --bins --examples
printf 'DN7_AGENT_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
build_project DN7-Relay bf4f6380f33ebd29aafee91fa8483e3eec5e9dbc6be26ce041674fe3377e43b8 -p dn7-relay -p dn7-relay-lab --bins
printf 'DN7_RELAY_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_LIVE_SERVER=%s/debug/dn7-server\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_INTEGRATED_FIXTURE=%s/DN7-Relay/tools/lab/integrated.py\n' "$stack" >>"$GITHUB_ENV"
