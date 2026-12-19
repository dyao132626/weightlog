# WeightLog — Personal Weight Journal with Supabase Cloud Sync

A calm, zero-build personal weight tracking web app designed to replace a notes app. Host it for free on **GitHub Pages** and sync your entries securely across phone and desktop using your own **Supabase** project.

## Features

- **Fast daily logging**: Log weight (`kg` or `lbs`), date, and an optional short note.
- **7-day moving average trendline**: Interactive SVG chart that smooths out daily fluctuations alongside your goal weight line.
- **Import directly from your notes app**: Paste raw lines from Apple Notes, Google Keep, Notion, or CSV (e.g., `Dec 12: 81.4 kg - morning fasted`, `2026-12-14 80.9`, `12/16/2026 177.8 lbs`).
- **Offline-first + Two-way Supabase sync**: Works immediately in `localStorage`, and merges changes automatically with Supabase when signed in.
- **Private by default**: Row Level Security (RLS) ensures only your authenticated account can read or write your data.
- **CSV export** and **Light / Dark mode**.

---

## 1. Set Up Supabase (Free Tier)

1. Create a free project at [supabase.com](https://supabase.com).
2. In your Supabase Dashboard, open **SQL Editor** → **New Query**, paste the contents of [`supabase/schema.sql`](./supabase/schema.sql), and click **Run**.
3. Go to **Project Settings** → **API** and copy:
   - **Project URL** (e.g., `https://xxxx.supabase.co`)
   - **Anon / Publishable Key**
4. *(Optional)* Open `config.js` and paste your `supabaseUrl` and `supabaseAnonKey` so the app is pre-connected on every device. (The anon key is safe to commit to GitHub because RLS protects your rows.)
   - Alternatively, leave `config.js` blank and enter them inside the app's **Local only / Cloud Sync** button.
5. In Supabase **Authentication** → **URL Configuration**, add your GitHub Pages URL (e.g. `https://<your-username>.github.io/<repo-name>/`) to **Site URL** and **Redirect URLs** if you plan to use Magic Links.

## 2. Upload to GitHub & Enable GitHub Pages

```bash
cd weight-tracker
git init
git add .
git commit -m "Initial WeightLog app"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

Then in your GitHub repository:
1. Go to **Settings** → **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Select `main` and `/ (root)`, then click **Save**.

Your personal weight tracker will be live at `https://<your-username>.github.io/<repo-name>/` within a minute.
