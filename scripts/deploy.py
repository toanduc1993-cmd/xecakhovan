#!/usr/bin/python3

import argparse
import os
import subprocess
import json

def run(command):
    status = os.system(command)
    if status != 0:
        quit()

#.dagrc
# export SA_CONFIG
# export DAG_HOME
# load nvm

def get_git_branch():
    """Get the symbolic name for the current git branch"""
    cmd = "git rev-parse --abbrev-ref HEAD".split()
    try:
        return subprocess.check_output(cmd,
                                       stderr=subprocess.DEVNULL).decode().strip()
    except subprocess.CalledProcessError:
        return None 

def main():
    current_branch = get_git_branch()
    parser = argparse.ArgumentParser("deploy.py")
    parser.add_argument('target', nargs='+', help="target server(s)")
    parser.add_argument('-b', '--branch', help="git branch", default=current_branch)
    parser.add_argument('-s', '--sync-db', action='store_true', help='sync database')
    parser.add_argument('-r', '--no-push', action='store_true', help='push current branch')
    parser.add_argument('-R', '--reload', help='pm2 process to reload')
    parser.add_argument('-d', '--dir', help="app directory")

    args = parser.parse_args()

    config_file = os.path.join(os.path.dirname(__file__), "deploy.json")
    env = {}
    if os.path.exists(config_file):
        file = open(config_file)
        env = json.load(file)

    sync_db = "false"
    if args.sync_db:
        sync_db = "true"

    if args.reload == "none":
        args.reload = ""

    if not args.no_push:
        print ("Push code to gitlab on branch", args.branch)
        run("git push origin {0}".format(args.branch))

    for target in args.target:
        host = target
        if target in env:
            d = env.get(target)
            host = d.get('host')
            if args.dir is None:
                if 'dir' in d:
                    args.dir = d.get('dir')
                else:
                    args.dir = '~/app'
            if args.reload is None:
                if 'reload' in d:
                    args.reload = d.get('reload')
                else:
                    args.reload = "all"

        print ("======= Update on {0} =========".format(host))
        command = "cd {3} && bash scripts/update.sh {0} {1} {2}".format(args.branch, sync_db, args.reload, args.dir)
        run("ssh {0} \"{1}\"".format(host, command))

if __name__ == "__main__":
    main()