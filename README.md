# 🍾 Bar Vault — Inventory Management

A real-time bar inventory tracker deployed on GitHub Pages, backed by Supabase (free PostgreSQL database).  
Any device that opens the URL sees live, synced data instantly.

---

## 🚀 Setup Guide (15 minutes)

### STEP 1 — Set up Supabase (free database)

1. Go to **https://supabase.com** and sign up for a free account
2. Click **"New Project"** → give it a name like `bar-vault` → set a database password → click Create
3. Wait ~2 minutes for the project to spin up
4. In the left sidebar go to **SQL Editor** → click **"New Query"**
5. Open the file `supabase-setup.sql` from this repo, paste the entire contents, and click **Run**
6. Go to **Settings → API** (left sidebar)
7. Copy:
   - **Project URL** (looks like `https://abcdefgh.supabase.co`)
   - **anon public** key (a long JWT string)

---

### STEP 2 — Configure the app

Open `src/supabase.js` and replace the placeholder values:

```js
const SUPABASE_URL = 'https://YOUR_PROJECT_ID.supabase.co'   // ← paste Project URL
const SUPABASE_ANON_KEY = 'YOUR_ANON_KEY_HERE'               // ← paste anon key
```

---

### STEP 3 — Push to GitHub

1. Create a new repository on **https://github.com/new**
   - Name it `bar-vault` (must match the `base` in `vite.config.js`)
   - Set it to **Public**
2. Push this code:

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/bar-vault.git
git push -u origin main
```

---

### STEP 4 — Enable GitHub Pages

1. Go to your repo on GitHub → **Settings** → **Pages** (left sidebar)
2. Under **Source**, select **"GitHub Actions"**
3. That's it! The workflow will auto-trigger on every push to `main`
4. After ~2 minutes, your app will be live at:

```
https://YOUR_USERNAME.github.io/bar-vault/
```

---

## 📱 Multi-device Access

Share the GitHub Pages URL with anyone who needs access.  
All changes (inventory updates, consumption entries) sync in **real-time** across all open tabs and devices — no refresh needed.

---

## 🗂️ Project Structure

```
bar-vault/
├── src/
│   ├── main.jsx          # React entry point
│   ├── App.jsx           # Main app (all UI + logic)
│   └── supabase.js       # Database config ← EDIT THIS
├── .github/
│   └── workflows/
│       └── deploy.yml    # Auto-deploy to GitHub Pages
├── supabase-setup.sql    # Run this in Supabase SQL Editor
├── vite.config.js        # Build config
├── package.json
└── index.html
```

---

## 🛠️ Local Development

```bash
npm install
npm run dev
```

App runs at `http://localhost:5173/bar-vault/`

---

## 📊 Database Tables

| Table | Purpose |
|---|---|
| `inventory` | All bar items with current stock, capacity, min threshold |
| `consumption_log` | Every consumption entry with date, amount, and notes |

Real-time subscriptions ensure all devices see changes the moment they happen.

---

## 🔒 Security Note

The app uses Supabase's **anon key** with Row Level Security policies that allow open read/write.  
This is fine for a private/internal bar tool. If you want to restrict access:
- Add Supabase Auth (email/password login)
- Update the RLS policies to require `auth.uid()`

---

*Built with React + Vite + Supabase + GitHub Pages*
