#!/bin/bash
set -euo pipefail
IFS=$'\n\t'
#how to make this run for Dev environment only?

BRANCH=$1
SYNC_DB=${2-false}

if [ -z $BRANCH ]; then
    echo "no branch"
    exit 1
fi

echo "Update code from $BRANCH"

git pull --no-edit origin $BRANCH

if [ $SYNC_DB == "true" ]; then
    echo "Sync database"
    node scripts/setup.js db --sync
fi

echo  "Reloading"

pm2 reload lilog