#!/bin/bash
# NOVA STREAM transcode queue worker.
#
# php-fpm runs with exec/shell_exec/proc_open disabled by BT-Panel hardening,
# so the web request only drops a *.job marker here. This single-threaded
# worker picks markers up one at a time and runs the CLI worker, which keeps
# exactly one ffmpeg on the box (it is a 1-core machine).
#
# Managed by systemd: nova-worker.service

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
QUEUE="$ROOT/data/queue"
JOBS="$ROOT/data/jobs"
PHP=/www/server/php/82/bin/php

[ -x "$PHP" ] || PHP="$(command -v php)"
[ -x "$PHP" ] || { echo "[worker] no php cli found" >&2; exit 1; }

mkdir -p "$QUEUE" "$JOBS"

echo "[worker] started $(date -Is) pid=$$ php=$PHP" >&2

while true; do
    picked=0
    for marker in "$QUEUE"/*.job; do
        [ -e "$marker" ] || continue
        id="$(basename "$marker" .job)"
        rm -f "$marker"

        case "$id" in
            ''|*[!0-9]*) continue ;;
        esac

        picked=1
        echo "[worker] job $id start $(date -Is)" >> "$JOBS/$id.log"
        timeout 7200 "$PHP" "$ROOT/lib/process.php" "$id" >> "$JOBS/$id.log" 2>&1
        rc=$?
        echo "[worker] job $id exit $rc $(date -Is)" >> "$JOBS/$id.log"

        # A crash without a marker would leave the row stuck on "processing".
        if [ "$rc" -ne 0 ] && [ ! -f "$JOBS/$id.done" ] && [ ! -f "$JOBS/$id.fail" ]; then
            echo "worker aborted (exit $rc)" > "$JOBS/$id.fail"
            "$PHP" -r '
                $id = (int) $argv[1];
                $db = new PDO("sqlite:" . $argv[2]);
                $st = $db->prepare("UPDATE videos SET status = ?, error = ? WHERE id = ? AND status = ?");
                $st->execute(["failed", "worker aborted", $id, "processing"]);
            ' "$id" "$ROOT/data/nova.db" >> "$JOBS/$id.log" 2>&1
        fi
    done

    [ "$picked" -eq 0 ] && sleep 3
done
