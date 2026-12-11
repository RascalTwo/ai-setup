#!/bin/bash
# Runs in WSL as a Windows scheduled task (a WSL process started over ssh dies when the call returns), with the job dir as cwd.
# Writes job.log, and `done` holding python's exit code when it ends.
home=${TRACE_SVG_HOME:-/root/trace-to-svg}
exec > job.log 2>&1
export HF_HUB_OFFLINE=1 SVG_MODEL_DIR=$home/model CUDA_VISIBLE_DEVICES=0
"$home/.venv-svg-hf/bin/python" svg_batch.py out in/*
echo $? > done
