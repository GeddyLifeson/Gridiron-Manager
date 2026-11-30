#!/bin/bash
n=$1; shift; q=$((n/4))
for o in "$@"; do
 for k in 0 1 2 3; do OVR="$o" OFF=$((k*q)) npx tsx _ttc.ts pro_2026 $q > /tmp/claude-0/ttc_$k.txt 2>&1 & done; wait
 echo "== $o"; cat /tmp/claude-0/ttc_*.txt | python3 ttcagg.py; done
