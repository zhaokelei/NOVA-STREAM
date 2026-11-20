#!/usr/bin/env bash
# Go 版后端（nova-goapi）的服务器侧初始化 / 更新。
# 由 deploy_go.py 上传后以 root 执行，可重复运行。
set -u

BIN=/usr/local/bin/nova-goapi
LOG=/var/log/nova-goapi.log
UNIT=/etc/systemd/system/nova-goapi.service
MEDIA=/var/www/streaming

echo "=== 1) Redis ==="
if ! systemctl is-active --quiet redis-server 2>/dev/null && ! systemctl is-active --quiet redis 2>/dev/null; then
  if [ -x /usr/bin/redis-server ]; then
    systemctl enable --now redis-server >/dev/null 2>&1 || systemctl enable --now redis >/dev/null 2>&1 || true
  else
    DEBIAN_FRONTEND=noninteractive apt-get install -y redis-server >/dev/null 2>&1 || true
    systemctl enable --now redis-server >/dev/null 2>&1 || true
  fi
fi
systemctl is-active --quiet redis-server 2>/dev/null || systemctl is-active --quiet redis 2>/dev/null \
  && echo "redis: active" || echo "redis: NOT running (将降级为内存队列)"

echo "=== 2) 二进制与日志 ==="
if [ -f "$BIN.new" ]; then
  chmod +x "$BIN.new"
  systemctl stop nova-goapi >/dev/null 2>&1 || true
  mv -f "$BIN.new" "$BIN"     # 原子替换，避免覆盖运行中的文件报 ETXTBSY
  echo "binary replaced"
fi
chmod +x "$BIN" 2>/dev/null
touch "$LOG"
mkdir -p "$MEDIA/data/chunks" "$MEDIA/hls" "$MEDIA/posters"
chown www:www "$LOG" 2>/dev/null

echo "=== 3) systemd unit ==="
cat > "$UNIT" <<'UNIT_EOF'
[Unit]
Description=NOVA Go API (gin + gorm + redis queue)
After=network.target

[Service]
Type=simple
User=www
Group=www
WorkingDirectory=/var/www/streaming
Environment=GOAPI_ADDR=127.0.0.1:8082
Environment=GOAPI_ENV=production
Environment=GOAPI_DB=/var/www/streaming/data/nova.db
Environment=GOAPI_DB_READONLY=false
Environment=GOAPI_ASSET_BASE=
Environment=GOAPI_REDIS=redis://127.0.0.1:6379/0
Environment=GOAPI_QUEUE=nova:transcode:jobs
Environment=GOAPI_MEDIA_ROOT=/var/www/streaming
Environment=GOAPI_JWT_SECRET=nova-goapi-2026-prod-secret
Environment=GOAPI_WORKERS=1
ExecStart=/usr/local/bin/nova-goapi
Restart=always
RestartSec=3
StandardOutput=append:/var/log/nova-goapi.log
StandardError=append:/var/log/nova-goapi.log

[Install]
WantedBy=multi-user.target
UNIT_EOF
systemctl daemon-reload
systemctl enable nova-goapi >/dev/null 2>&1

echo "=== 4) nginx: /go/ -> 127.0.0.1:8082 ==="
cat > /tmp/nova_go_block.conf <<'NGX_EOF'
    #NOVA-GO-START
    # 正式版：根路径直接交给 Go 前端（前端是 hash 路由，不需要额外 path）
    location = / {
        proxy_pass http://127.0.0.1:8082/;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
    }

    # 后台默认用 Go 版（PHP 后台已下线，需要时临时把这段注释掉即可恢复）
    location = /admin { return 301 /admin/; }

    location ^~ /admin/ {
        proxy_pass http://127.0.0.1:8082/admin/;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location ^~ /go/ {
        proxy_pass http://127.0.0.1:8082/;
        proxy_http_version 1.1;
        # 不清空 Connection 时，nginx 会复用一条 Go 已关闭的 keepalive 连接，
        # 请求会挂到超时才返回（静态脚本尤其明显，页面直接卡在"加载中"）
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
    #NOVA-GO-END

NGX_EOF

python3 - <<'PY'
import io, re
block = io.open('/tmp/nova_go_block.conf', encoding='utf-8').read()
for path in ['/www/server/panel/vhost/nginx/tv.5t.pw.conf',
             '/www/server/panel/vhost/nginx/nova-stream.conf']:
    try:
        s = io.open(path, encoding='utf-8', errors='replace').read()
    except OSError as e:
        print('skip', path, e); continue
    s = re.sub(r'\n?[ \t]*#NOVA-GO-START.*?#NOVA-GO-END\n', '\n', s, flags=re.S)
    idx = s.find('# Front controller')
    if idx == -1:
        idx = s.rfind('\n}')
    s = s[:idx] + block + s[idx:]
    io.open(path, 'w', encoding='utf-8').write(s)
    print('patched', path)
PY

if nginx -t 2>/tmp/nova_go_nginx.err; then
  systemctl reload nginx; echo "nginx reloaded"
else
  echo "NGINX TEST FAILED:"; cat /tmp/nova_go_nginx.err
fi

echo "=== 5) 重启服务 ==="
systemctl restart nova-goapi
sleep 2
systemctl is-active nova-goapi

echo "=== 6) 自检 ==="
curl -s -m 8 http://127.0.0.1:8082/api/health; echo
curl -s -m 8 -o /dev/null -w "public /go/api/home -> %{http_code}\n" https://tv.5t.pw/go/api/home
curl -s -m 8 -o /dev/null -w "public /go/ -> %{http_code}\n" https://tv.5t.pw/go/
redis-cli LLEN nova:transcode:jobs 2>/dev/null | sed 's/^/queue depth: /'
