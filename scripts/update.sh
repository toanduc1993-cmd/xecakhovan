#!/bin/bash
set -euo pipefail
IFS=$'\n\t'
#branch must be prod for production env.
BRANCH=$1
SYNC_DB=${2-false}
RELOAD=${3-""}

source ~/.nvm/nvm.sh

if [ $SA_CONFIG == "live" ]; then
    BRANCH="prod"
fi

echo "Update code from $BRANCH"

git pull --no-edit origin $BRANCH

if [ $SYNC_DB == "true" ]; then
    echo "Sync database"
    node scripts/setup.js db --sync
fi

if [ -n "$RELOAD" ]; then
    echo "Reload $RELOAD"
    pm2 reload $RELOAD
fi