# SounAura Admin Centre setup

The desktop UI uses the existing `create-invite` Edge Function and adds one read-only
Edge Function, `admin-dashboard`, to verify administrator status and fetch recent
invitation metadata.

## Deploy

From the project root, with the Supabase CLI installed and the correct project linked:

```powershell
supabase functions deploy admin-dashboard
```

The function uses the existing Supabase project secrets:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

No database migration is required. It reads the existing `beta_admins` and
`beta_invites` tables. The signed-in user's access token is attached automatically
by the Supabase client; do not paste tokens or service-role keys into the UI.

The account must already have a row in `public.beta_admins` with `is_active = true`.
Invitation creation remains enforced by the existing `create-invite` Edge Function.

## Build on Windows

```powershell
npm ci
npm run typecheck
npm run build:web
npm run build
```

The uploaded source archive did not include `.env` files. Keep your existing local
`.env` file with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; never commit it.
