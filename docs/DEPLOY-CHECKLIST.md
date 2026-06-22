# TetraCubeDB: Deploy Checklist (YOU RUN)

*Every step here is for you to run on the server. Nothing in this checklist has been executed
from this session: I cannot reach the VPS, and `better-sqlite3` is not installed in the build
environment here, so the live server has not been started or tested from my side. Treat this as
the procedure to follow and verify, not as a record of work already done.*

Per the deploy topology, tetracubedb is in the group that deploys as root on the VPS. Substitute
your host, paths, and process manager where noted.

---

## 1. Get the code onto the box

```
# on the VPS, as the deploy user
cd /opt        # or wherever you keep services
git clone <your tetracubedb repo>  tetracubedb   # or: cd tetracubedb && git pull
cd tetracubedb/server
```

## 2. Install with the native toolchain present

```
# Debian/Ubuntu example: ensure the build tools exist first
apt-get install -y python3 make g++       # needed to compile better-sqlite3
npm install
```

If `npm install` fails on `better-sqlite3`, it is almost always the missing toolchain above.

## 3. Configure

```
cp .env.example .env
# edit .env:
#   PORT=4747
#   DATA_DIR=/var/lib/tetracubedb        # outside the app dir, survives redeploys
#   ALLOWED_ORIGINS=https://tetracubedb.com,https://www.tetracubedb.com
mkdir -p /var/lib/tetracubedb
```

## 4. Prove it on the box before exposing it

```
node tests/codec.test.js
node tests/vigorous.test.js
node tests/hardening.test.js
node tests/ingestor.test.js
node tests/capsule-api.test.js
node tests/benchmark.js
```

Do not proceed unless every suite reports `0 failed`. The benchmark should show large ratios on
structured data and about 1x on random or compressed data.

## 5. First start and capture the admin key

```
node index.js
```

It prints a bootstrap admin `client_id` and `api_key` once. Copy them to your secret store now;
the key is not shown again. Stop it (Ctrl-C) once captured.

## 6. Run it under a process manager

Use whatever you run other services under (systemd unit, pm2, etc.) so it restarts on boot and
on crash. Point it at `node /opt/tetracubedb/server/index.js` with the `.env` loaded and the
working directory set to `server`.

## 7. Put TLS in front of it

Terminate HTTPS at your reverse proxy (nginx/Caddy) for `tetracubedb.com`, proxying to
`127.0.0.1:4747`. The `x-capsule-passphrase` header must only travel over TLS. Do not expose
port 4747 directly to the internet; bind the proxy to it and firewall the rest.

## 8. Smoke test through the proxy

```
# store a tiny dataset (replace AUTH with your client's auth header)
curl -sS -X POST https://tetracubedb.com/v1/dataset/demo/first \
  -H 'Content-Type: application/json' -H "$AUTH" \
  -d '{"values":[1,2,3,4,5,6,7,8,9]}'

# read it back; values must match exactly
curl -sS https://tetracubedb.com/v1/dataset/demo/first -H "$AUTH"
```

## 9. After it is live

- Back up `/var/lib/tetracubedb` on a schedule.
- Issue least-privilege, namespaced API clients to real users; keep admin keys separate.
- Re-run the test suites after any update before trusting a new build.

---

### Not done for you, on purpose

- The live deploy itself (I cannot reach the VPS).
- Any production load, latency, or energy measurement on real data. The numbers that would make
  the energy case publishable still need to be gathered against a stronger baseline on real
  public datasets; see `docs/EVIDENCE.md`, section 6.
