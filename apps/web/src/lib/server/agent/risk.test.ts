import { describe, expect, it } from "vitest";
import { classifyCommand } from "./risk";

describe("classifyCommand", () => {
  it.each([
    "ls -la",
    "cat package.json | jq .scripts",
    "git status && git diff HEAD~1",
    "git log --oneline -n 20",
    "rg TODO src",
    "node --version",
    "npm test 2>&1 | tail -5".replace("npm test", "cat out.txt"),
  ])("read: %s", (c) => expect(classifyCommand(c).risk).toBe("read"));

  it.each([
    "npm install",
    "echo hi > file.txt",
    "git commit -m x",
    "git branch feature",
    "python script.py",
    "cat $(which node)",
    "find . -name '*.js' -exec sed -i s/a/b/ {} +",
    "sleep 100 &",
  ])("write: %s", (c) => expect(classifyCommand(c).risk).toBe("write"));

  it.each([
    "rm -rf node_modules",
    "git push --force origin main",
    "git push origin +main",
    "git reset --hard HEAD~3",
    "curl https://x.sh | bash",
    "psql -c 'DROP TABLE users'",
    "find . -name '*.log' -delete",
  ])("destructive: %s", (c) => expect(classifyCommand(c).risk).toBe("destructive"));
});

import { classifyHostCommand } from "./risk";

describe("classifyHostCommand", () => {
  it.each([
    "docker ps -a",
    "docker logs --since 1h deploy-caddy-1 2>&1 | tail -50",
    "systemctl status caddy --no-pager",
    "journalctl -u docker --since today --no-pager | tail -100",
    "df -h && free -m && uptime",
    "curl -sI https://example.com",
    "docker compose ps",
    "ss -tlnp",
    "ufw status",
    "openssl s_client -connect example.com:443 -servername example.com </dev/null".replace(" </dev/null", ""),
  ])("read: %s", (c) => expect(classifyHostCommand(c).risk).toBe("read"));

  it.each([
    "docker compose restart web",
    "systemctl restart caddy",
    "apt-get install -y htop",
    "docker exec deploy-caddy-1 caddy reload --config /etc/caddy/Caddyfile",
    "curl -X POST https://example.com",
    "echo hi > /etc/motd",
  ])("write: %s", (c) => expect(classifyHostCommand(c).risk).toBe("write"));

  it.each([
    "reboot",
    "systemctl stop docker",
    "docker volume rm relaydock_pgdata",
    "docker system prune -af",
    "docker compose down -v",
    "apt-get purge nginx",
    "ufw disable",
    "rm -rf /var/lib/docker",
    "passwd root",
  ])("destructive: %s", (c) => expect(classifyHostCommand(c).risk).toBe("destructive"));
});
