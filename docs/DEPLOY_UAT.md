# Deploying the UAT environment on Coolify

UAT = a separate Coolify **environment** called `uat` inside the **AmeerJwellery** project,
running the `uat` branch against the `ameer_erp_uat` database. Production is a different
environment/app/database and is **not** touched by anything here.

| Item | Value |
|---|---|
| Coolify | https://cool.eyediaworks.in |
| Project / environment | AmeerJwellery / **uat** (new) |
| App name | `ameer-erp-uat` |
| Repository / branch | https://github.com/nandhumyworld/Ameer-jewellery-erp · branch **`uat`** |
| Build pack | **Dockerfile** (repo root) · port **3001** |
| Domain | https://erp-uat.eyediaworks.in |
| Database | shared-databases → postgresql-database → db `ameer_erp_uat` (user `ameer_erp_uat`) |

## 1. DNS (once)
At your DNS provider for `eyediaworks.in` add:

```
Type: A    Name: erp-uat    Value: 69.62.84.73    TTL: Auto
```

## 2. Create the `uat` environment
Coolify → **Projects → AmeerJwellery** → **+ Add** environment → name `uat`.

## 3. Create the app
Inside **AmeerJwellery / uat** → **+ New → Public Repository** (or your GitHub App if the repo is private):
- Repository URL: `https://github.com/nandhumyworld/Ameer-jewellery-erp`
- Branch: `uat`
- Build Pack: **Dockerfile**
- Ports Exposes: `3001`
- Name: `ameer-erp-uat`
- Domains: `https://erp-uat.eyediaworks.in`

## 4. Environment variables (app → Environment Variables → Developer view, paste)

```env
APP_ENV=uat
NODE_ENV=production
PORT=3001
TZ=Asia/Kolkata
DATABASE_URL=<copy UAT_DATABASE_URL from .secrets/database-urls.env>
DATABASE_SSL=false
SHOP_NAME=AMEER JEWELLERY
INITIAL_ADMIN_USERNAME=admin
INITIAL_ADMIN_PASSWORD=<choose a strong temporary password>
INITIAL_ADMIN_PIN=<choose a 4-digit PIN>
SESSION_TTL_HOURS=12
COOKIE_SECURE=true
ENABLE_LAN_PRINTING=false
SEED_DEMO=false
```

Notes:
- `DATABASE_URL` uses the **internal** host `koko04os04kko8wko8w0s8sw:5432` - it only works from apps on Coolify.
- `INITIAL_ADMIN_*` are used **only once**, when the users table is empty. The admin must change the
  password at first login. Changing these values later has no effect.
- Never set `SEED_DEMO=true` on UAT/production: demo tag numbers (RG-001...) would be used up forever.

## 5. Deploy
Click **Deploy** and watch the logs. A good first start shows:

```
[migrate] applying 001_core_schema.sql
[migrate] applying 002_users_roles.sql
[auth] created first admin user "admin" (must change password at first login)
  Ameer Jewellery ERP (uat) on 0.0.0.0:3001
```

The Dockerfile has a health check on `/api/health`; Coolify shows the app as healthy when the database is reachable.

## 6. First login & setup
1. Open https://erp-uat.eyediaworks.in → log in as `admin` with the temporary password → set a new password.
2. **Users & Roles**: create OWNER and STAFF logins; adjust which features each role sees.
3. Set gold/silver rates in the top bar.
4. **Excel & Sales → Download template**, fill in the stock from the client's current tagging app
   (keep their existing tag numbers in `item_code`), then import. Every duplicate or retired tag is
   listed as skipped with the reason.

## 7. Updating UAT
Merge/push to the `uat` branch, then **Redeploy** in Coolify (or enable auto-deploy via webhook).
New database changes are new files in `db/migrations/` (never edit an applied one); they run
automatically on start.

## 8. Backups
Coolify → shared-databases → postgresql-database → **Backups**: add a daily scheduled backup that
includes `ameer_erp_uat` (and later `ameer_erp_prod`).
