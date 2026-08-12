# 款序 · 共享付款台 部署说明

## 访问地址

| 站点 | URL | 说明 |
| --- | --- | --- |
| 款序共享付款台 | https://information-share.feizhang233.com | 本站 |
| FastAPI 文档 | https://information-share.feizhang233.com/api/docs | 后端 API |

## 架构

```text
浏览器
  -> Cloudflare DNS/CDN
  -> 专用 tunnel "information-share" (3534dcf5-...)
  -> /api/*  -> 127.0.0.1:8005  FastAPI (docker: payment-api)
  -> /*      -> 127.0.0.1:8004  vinext (pm2: payment-web)
                     |
                     +-- MySQL (docker: payment-mysql, 仅容器网)
```

## 本机路径

- 代码：`/home/fei/Work/Simple-Transfer-Information-Sharing-Platform`
- Tunnel 配置：`/home/fei/.cloudflared/config-information-share.yml`
- Tunnel 凭据：`/home/fei/.cloudflared/3534dcf5-7afe-45d8-af7a-94bff253deb4.json`

## 进程

```bash
# Backend
cd /home/fei/Work/Simple-Transfer-Information-Sharing-Platform
docker compose up -d --build

# Frontend + tunnel
pm2 start ecosystem.config.cjs
# 或：
pm2 restart payment-web payment-tunnel
pm2 save
```

## 更新前端

```bash
cd /home/fei/Work/Simple-Transfer-Information-Sharing-Platform
npm ci
NODE_OPTIONS='--max-old-space-size=768' npm run build
# 必须立刻重启：否则 SSR 仍引用旧的 /assets/* 哈希，而磁盘文件已被新构建替换。
# 中间态若被 Cloudflare 缓存 404，新设备会一直卡在“正在连接付款平台”。
pm2 restart payment-web
```

构建后建议立刻核验（本地与公网都应 200）：

```bash
html=$(curl -sS http://127.0.0.1:8004/)
for f in $(printf '%s' "$html" | tr '"' '\n' | grep -E '^/assets/'); do
  curl -sS -o /dev/null -w "%{http_code} $f\n" "http://127.0.0.1:8004$f"
done
for f in $(curl -sS https://information-share.feizhang233.com/ | tr '"' '\n' | grep -E '^/assets/'); do
  curl -sS -o /dev/null -w "%{http_code} $f\n" "https://information-share.feizhang233.com$f"
done
```

若公网返回 `cf-cache-status: HIT` 且状态为 404，请在 Cloudflare 控制台对该 hostname 做 **Purge Cache**（或至少 purge 对应 `/assets/*` URL），再重新核验。

## 健康检查

```bash
curl -sS http://127.0.0.1:8005/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8004/
curl -sS https://information-share.feizhang233.com/api/health
curl -sS -o /dev/null -w '%{http_code}\n' https://information-share.feizhang233.com/
```
