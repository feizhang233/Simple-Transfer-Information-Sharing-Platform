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
pm2 restart payment-web
```

## 健康检查

```bash
curl -sS http://127.0.0.1:8005/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8004/
curl -sS https://information-share.feizhang233.com/api/health
curl -sS -o /dev/null -w '%{http_code}\n' https://information-share.feizhang233.com/
```
