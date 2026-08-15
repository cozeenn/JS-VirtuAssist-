# Admin dashboard setup

The private dashboard is available at `/admin.html`. It will become operational after the database and Vercel secrets below are configured.

## 1. Create the Supabase table

1. Create a free project at https://supabase.com/dashboard.
2. Open **SQL Editor** in that project.
3. Paste and run the contents of `supabase-setup.sql`.
4. Open **Project Settings → API** and copy the project URL and the server-side `service_role` key.

The table has Row Level Security enabled and grants no browser roles access. The service-role key must never be placed in HTML or committed to Git.

## 2. Add Vercel environment variables

In the Vercel project, open **Settings → Environment Variables** and add these for Production:

- `SUPABASE_URL`: your Supabase project URL (`NEXT_PUBLIC_SUPABASE_URL` is also supported)
- `SUPABASE_SERVICE_ROLE_KEY`: the server-side service-role key (`SUPABASE_SECRET_KEY` is also supported for current projects)
- `ADMIN_PASSWORD`: a long, unique password for `/admin.html`
- `ADMIN_SESSION_SECRET`: at least 32 random characters used to sign sessions
- `CONTACT_EMAIL`: `jsvirtuassolutions@gmail.com`
- `SITE_URL`: `https://jsvirtuassist.vercel.app`

Keep the existing `GROQ_API_KEY` for the chat assistant.

## 3. Redeploy and test

Environment-variable changes apply only to new deployments. Redeploy the latest commit after adding them.

1. Submit a test inquiry from the public contact form.
2. Confirm that the agency receives the email notification.
3. Visit `https://jsvirtuassist.vercel.app/admin.html` and sign in with `ADMIN_PASSWORD`.
4. Confirm the application appears and that status/notes changes persist.

The API still emails inquiries if Supabase has not yet been configured, but the admin dashboard cannot load or manage applications until the database variables are present.
