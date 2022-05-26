#!/bin/bash

#how to make this run for Dev environment only?

BRANCH=$1

echo "Update code from $BRANCH"

git pull --no-edit origin $BRANCH

echo "Sync database"

node scripts/setup.js db --sync

echo  "Reloading"

pm2 reload lilog