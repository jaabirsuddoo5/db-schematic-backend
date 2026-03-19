# DB Schematic Generator — Backend

## Stack
- Node.js + Express
- MongoDB Atlas
- JWT Authentication
- Hosted on Render

---

## Deployment Steps

### 1. MongoDB Atlas
- Log into MongoDB Atlas
- Create a new database called `db_schematic` (or reuse your existing cluster)
- Go to **Database Access** → add a user with read/write access
- Go to **Network Access** → Add IP `0.0.0.0/0` (allow all, needed for Render)
- Copy your connection string — it looks like:
  `mongodb+srv://username:password@cluster.mongodb.net/db_schematic`

---

### 2. GitHub
- Create a new repo called `db-schematic-backend`
- Push these files to it:
  - `server.js`
  - `package.json`
  - `index.html`
  - `.env.example` (do NOT push `.env`)
- Add a `.gitignore` file with:
  ```
  node_modules/
  .env
  ```

---

### 3. Render — Backend API
- Go to https://render.com → New → **Web Service**
- Connect your GitHub repo `db-schematic-backend`
- Settings:
  - **Name:** db-schematic-api
  - **Runtime:** Node
  - **Build Command:** `npm install`
  - **Start Command:** `node server.js`
  - **Instance Type:** Free
- Add Environment Variables:
  ```
  MONGODB_URI = mongodb+srv://...your atlas uri...
  JWT_SECRET  = some_long_random_string_here
  ADMIN_USER  = dbsadmin
  ADMIN_PASS  = your_secure_password
  PORT        = 3000
  ```
- Click **Create Web Service**
- Wait for deploy. Your API URL will be something like:
  `https://db-schematic-api.onrender.com`

---

### 4. Update index.html
- Open `index.html`
- Find this line near the top of the script:
  ```js
  const API = 'https://YOUR-RENDER-APP.onrender.com';
  ```
- Replace with your actual Render URL:
  ```js
  const API = 'https://db-schematic-api.onrender.com';
  ```

---

### 5. Render — Frontend (Static Site)
- Go to Render → New → **Static Site**
- Connect the same GitHub repo
- Settings:
  - **Name:** db-schematic
  - **Publish directory:** `.` (root, since index.html is in root)
  - **Build Command:** (leave empty)
- Click **Create Static Site**
- Your app URL will be something like:
  `https://db-schematic.onrender.com`

---

## Admin — Creating Users

Use any API client (Postman, Thunder Client, or curl) to create users.

**Create a user:**
```
POST https://db-schematic-api.onrender.com/api/users
Authorization: Basic (base64 of ADMIN_USER:ADMIN_PASS)
Content-Type: application/json

{
  "name": "John Smith",
  "username": "johnsmith",
  "password": "their_password",
  "startDate": "2025-01-01",
  "endDate": "2026-01-01"
}
```

**List all users:**
```
GET https://db-schematic-api.onrender.com/api/users
Authorization: Basic (base64 of ADMIN_USER:ADMIN_PASS)
```

**Update a user (extend subscription, suspend, etc.):**
```
PUT https://db-schematic-api.onrender.com/api/users/:id
Authorization: Basic (base64 of ADMIN_USER:ADMIN_PASS)
Content-Type: application/json

{
  "endDate": "2027-01-01",
  "suspended": false
}
```

**Delete a user:**
```
DELETE https://db-schematic-api.onrender.com/api/users/:id
Authorization: Basic (base64 of ADMIN_USER:ADMIN_PASS)
```

### Generating Basic Auth header
In Postman: Auth tab → Basic Auth → enter ADMIN_USER and ADMIN_PASS.
Or manually: base64 encode `dbsadmin:your_password` and send as `Authorization: Basic <encoded>`.

---

## How Subscription Works
- Each user has a `startDate` and `endDate` (YYYY-MM-DD)
- On login: if today is outside that range, login is rejected
- Every page load: the app calls `/api/auth/me` to verify the token is still valid
- If subscription expires mid-session, the next page load will log the user out
- If expiry is within 14 days, a yellow warning banner appears in the app

---

## Health Check
```
GET https://db-schematic-api.onrender.com/health
```
Returns `{ "status": "ok" }` — use this to check if Render is awake.

> Note: Render free tier spins down after 15 minutes of inactivity.
> First request after sleep takes ~30 seconds. Upgrade to paid to avoid this.
