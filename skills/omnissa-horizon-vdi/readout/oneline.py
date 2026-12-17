#!/usr/bin/env python3
"""Join a PowerShell script into one pasteable line (drops comment lines). Usage: oneline.py dump.ps1 [prefix] | pbcopy"""
import sys
lines = [l.strip() for l in open(sys.argv[1]).read().splitlines() if l.strip() and not l.strip().startswith('#')]
one = ' '.join(x if x.endswith(('{', ';')) else x + ';' for x in lines).replace('; }', '}').replace(';}', '}')
print((sys.argv[2] + ' ' if len(sys.argv) > 2 else '') + one, end='')
