#!/bin/bash
set -euo pipefail
IFS=$'\n\t'

function show_help(){
    echo "options: "
    echo "-b: git branch"
    echo "-t: target"
    echo "-s: sync database"
    echo "-r: remote code, no git push"
    exit 0
}

SYNC_DATABASE="false"
BRANCH=""
TARGET="TEST"
GIT_PUSH="true"

#start processing arguments
POSITIONAL_ARGS=()
OPT_HOLDER=""
while [[ $# -gt 0 ]]; do

  #xu li truong hop combined options
  if [[ -z $OPT_HOLDER ]]; then OPT_HOLDER=$1; fi
  if [[ $OPT_HOLDER =~ ^-[a-zA-Z]{2,} ]]; then
    OPT="${OPT_HOLDER:0:2}"
    OPT_HOLDER="-${OPT_HOLDER:2}"
  else
    OPT=$OPT_HOLDER
    OPT_HOLDER=""
  fi

  VAL=""
  case $OPT in
    -b|--branch)
      VAL=${2-""}
      if [[ $VAL == -* ]]; then VAL=""; fi
      
      BRANCH=$VAL
      ;;
    -t|--target)
      VAL=${2-""}
      if [[ $VAL == -* ]]; then VAL=""; fi
      
      TARGET="$VAL"
      ;;
    -s)
      SYNC_DATABASE="true"
      ;;
    -r)
      GIT_PUSH="false"
      ;;
    -*|--*)
      echo "Unknow option $OPT"
      show_help
      ;;
    *)
      POSITIONAL_ARGS+=("$1") # save positional arg
      ;;
  esac

  #pass argument
  if [[ -z $OPT_HOLDER ]]; then  shift;  fi
  #pass value
  if [[ -n $VAL ]]; then shift; fi
  
done
set -- "${POSITIONAL_ARGS[@]}" # restore positional parameters

if [ -z $BRANCH ]; then echo "No branch"; exit 1; fi

if [ $GIT_PUSH == "true" ]; then
    echo "Pushing code to gitlab"
    git push origin $BRANCH
fi 

echo "================ Update on $TARGET ================"
ssh ipcoms@devtest "cd /home/ipcoms/liberico-logistics; bash ./scripts/update.sh $BRANCH $SYNC_DATABASE"