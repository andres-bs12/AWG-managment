#!/usr/bin/env bash
# Removes the local copy of production started by up.sh, with its database and uploads.
set -uo pipefail
docker rm -f awgcheck-frontend awgcheck-backend awgcheck-postgres >/dev/null 2>&1
docker volume rm awgcheck_pg awgcheck_uploads >/dev/null 2>&1
docker network rm awgcheck >/dev/null 2>&1
echo "local copy removed"
