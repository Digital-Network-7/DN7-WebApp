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
build_project DN7-Server 116a664ed8209deabbf1b7285df86e567a6d6964cff42a400a736e32fa555c56 --bin dn7-server
build_project DN7-Agent dbc18bafe517c38666c089e471fcfcd50f87d630baf0b01ef5b31b5cbbaff65f -p dn7-agent-local --bins --examples
printf 'DN7_AGENT_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
build_project DN7-Relay 1040b90890a76883e19a6de323e430542d1d30981ce082fe5cf28630d7a79c87 -p dn7-relay -p dn7-relay-lab --bins
printf 'DN7_RELAY_BIN_DIR=%s/debug\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_LIVE_SERVER=%s/debug/dn7-server\n' "$CARGO_TARGET_DIR" >>"$GITHUB_ENV"
printf 'DN7_INTEGRATED_FIXTURE=%s/DN7-Relay/tools/lab/integrated.py\n' "$stack" >>"$GITHUB_ENV"
