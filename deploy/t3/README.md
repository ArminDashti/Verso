# Verso on t3 — deployment notes

Verso is this LibreChat checkout, customized for Armin's t3 server
(`t3-new`, 2.144.27.124) at **https://chat.xaigrok.ir**. It replaces the
removed Open WebUI ("Mentis") deployment.

## Shape

| Item | Value |
|---|---|
| Compose file (server) | `/cloud-admin/docker/verso/docker-compose.t3.yml` |
| Services | `verso` (api, prebuilt `librechat-dev` image), `verso-mongodb` (`mongo:8.0.20` via ECR public mirror — docker.io returns 403 from t3), `verso-omni-doc` (document parse/convert/OCR service ported from `ArminDashti/Mentis` `docker/doc-parser`) |
| Omitted | RAG (`rag_api`+`pgvector`), Meilisearch (`SEARCH=false`), admin-panel, image build for api |
| Omni-doc | Source under `deploy/t3/omni-doc/` (synced to `/cloud-admin/docker/verso/omni-doc`), image `verso-omni-doc:latest` built on t3, bind data `/cloud-admin/docker/verso/omni-doc-data`, loopback API/UI `127.0.0.1:18095`, reachable on `t3-net` as `http://omni-doc:8095`. Outbound LLM/OCR traffic uses `HTTP(S)_PROXY=http://mullvad-uk:8779` (`opencode-go-proxy` in the mullvad-uk / SoftEther UK netns). LLM provider configured via `/providers`; logs stay in its `logs.db` |
| Public path | Cloudflare → HAProxy `:443` → `verso:3080` |
| t3-net address | `172.23.0.111` (aliases `verso`, `versochat`, `chat`); registered in `t3-boot-stack.sh` |
| Loopback | `127.0.0.1:3081→3080` for health checks / local admin API |
| Model endpoint | OpenCode Go, OpenAI-compatible: `https://opencode.ai/inference/go/openai/v1`, default model `deepseek-v4.1-flash` ("DeepSeek V4.1 Flash 1017", chat-completions). Key in server `.env` as `OPENCODE_GO_API_KEY`, referenced from `librechat.yaml` — never commit it. OpenCode Go also requires an `x-opencode-session` header; `librechat.yaml` sends `verso-{{LIBRECHAT_BODY_CONVERSATIONID}}` (per-conversation, always non-empty). |
| Data | Bind dirs under the compose dir: `data-node/` (MongoDB), `data/` (app data + `.env.temp`), `uploads/`, `logs/` — all owned by `cloud-admin` |
| Config | `librechat.yaml` (this dir → server compose dir), `.env` (server-only, `chmod 600`) |

Memory limits: api `1280m`, mongodb `640m` (WiredTiger cache 0.25 GB) —
sized for the 4 vCPU / 3.8 GiB host. MongoDB sits on an `internal:true`
network with no egress; only the api container reaches t3-net/internet.

## Deploy / update

```bash
# On the server in /cloud-admin/docker/verso/ (files copied from this repo):
docker compose -f docker-compose.t3.yml pull
docker compose -f docker-compose.t3.yml up -d
docker compose -f docker-compose.t3.yml logs -f api   # Ctrl-C to stop following
curl -s http://127.0.0.1:3081/ -o /dev/null -w '%{http_code}\n'   # expect 200
```

App-code updates are just an image pull + recreate of `verso`
(app containers are safe to restart; never touch the VPN-path
containers). Config-only changes: edit `librechat.yaml`/`.env`, then
`docker compose -f docker-compose.t3.yml up -d api`.

## Users (initial provisioning)

LibreChat grants `ADMIN` to the **first** registered user on an empty
database; later users get `USER`. Provisioning order on a fresh deploy:

1. Deploy with `ALLOW_REGISTRATION=true` (loopback/HAProxy not yet public, or do it fast).
2. Register `root@versoai.ir` → ADMIN (becomes the first account).
3. Register `arminonline71@gmail.com` → USER.
4. Verify roles: `docker exec verso-mongodb mongosh LibreChat --quiet --eval 'db.users.find({}, {email:1, role:1}).forEach(printjson)'`
5. Set `ALLOW_REGISTRATION=false` in server `.env`, recreate api:
   `docker compose -f docker-compose.t3.yml up -d api`

No SMTP is configured: password-reset emails cannot be sent
(`ALLOW_PASSWORD_RESET=false`). An admin can reset a user's password
via MongoDB/`mongosh` if ever needed.

## HAProxy / TLS

- SNI + Host `chat.xaigrok.ir` → `be_versochat` → `versochat:3080`.
  The compose keeps the `versochat` t3-net alias so the existing HAProxy
  backend resolves without a HUP; renaming the backend to `be_verso`
  (`verso:3080`) is an optional follow-up.
- Origin cert: self-signed `chat.xaigrok.ir.pem` in the HAProxy certs
  dir (Cloudflare SSL mode *full* accepts it at the origin; browsers
  see the Cloudflare edge cert). It is not in the certbot renew hook.
- Reloads are HUP only: `docker kill -s HUP haproxy` — never restart.

## Rollback

Backups of HAProxy/boot configs live in
`/cloud-admin/backups/remove-dogan-openwebui-20261213-170332/` (previous
removal) and `/cloud-admin/backups/verso-deploy-<timestamp>/`
(created before the HAProxy chat route was re-added). To roll back the
deployment: restore those configs in place, HUP HAProxy, then
`docker compose -f docker-compose.t3.yml down` (add `-v` only if you
also want the project network gone; bind-dir data stays unless deleted).
