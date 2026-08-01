/**
 * 款序 · 共享付款台 process manager
 *
 * - API + MySQL: Docker Compose (payment-api, payment-mysql)
 * - Web UI: vinext production server on 127.0.0.1:8004
 * - Public hostname: information-share.feizhang233.com
 *   (dedicated Cloudflare tunnel, config-information-share.yml)
 */
module.exports = {
  apps: [
    {
      name: "payment-web",
      cwd: "/home/fei/Work/Simple-Transfer-Information-Sharing-Platform",
      script: "npm",
      args: "run start",
      interpreter: "none",
      env: {
        NODE_ENV: "production",
        PORT: "8004",
        HOSTNAME: "127.0.0.1",
      },
      max_restarts: 20,
      min_uptime: "5s",
    },
    {
      name: "payment-tunnel",
      cwd: "/home/fei/Work/Simple-Transfer-Information-Sharing-Platform",
      script: "/usr/bin/cloudflared",
      args: "--no-autoupdate --config /home/fei/.cloudflared/config-information-share.yml tunnel run",
      interpreter: "none",
      max_restarts: 20,
      min_uptime: "5s",
    },
  ],
};
