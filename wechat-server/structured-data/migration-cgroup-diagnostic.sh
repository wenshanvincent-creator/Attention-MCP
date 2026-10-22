#!/bin/bash
# Read-only and shell builtins only: no Python, Docker CLI, key scan or writes.
printf 'phase=host_pressure\n'
for path in /proc/meminfo /proc/pressure/memory /proc/pressure/io /proc/sys/vm/swappiness; do
  printf 'file=%s\n' "$path"
  while IFS= read -r line; do printf '%s\n' "$line"; done < "$path"
done
for pid in 2304 1218 1215 1726; do
  if [[ ! -r /proc/$pid/cgroup ]]; then continue; fi
  IFS= read -r name < /proc/$pid/comm
  printf 'pid=%s comm=%s\n' "$pid" "$name"
  group=''
  while IFS=: read -r hierarchy controllers candidate; do
    if [[ "$hierarchy" == 0 ]]; then group="$candidate"; fi
  done < /proc/$pid/cgroup
  printf 'cgroup=%s\n' "$group"
  if [[ -z "$group" ]]; then continue; fi
  for metric in memory.current memory.max memory.high memory.swap.current memory.swap.max memory.events memory.pressure io.pressure io.stat; do
    path="/sys/fs/cgroup${group}/${metric}"
    if [[ ! -r "$path" ]]; then continue; fi
    printf 'metric=%s\n' "$metric"
    while IFS= read -r line; do printf '%s\n' "$line"; done < "$path"
  done
  while read -r metric value; do
    case "$metric" in
      anon|file|kernel|pgmajfault|workingset_refault_anon|workingset_refault_file) printf '%s=%s\n' "$metric" "$value" ;;
    esac
  done < "/sys/fs/cgroup${group}/memory.stat"
done
printf 'phase=complete\n'
