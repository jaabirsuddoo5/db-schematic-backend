require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dbs_secret_2025';
const ADMIN_USER = process.env.ADMIN_USER || 'dbsadmin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'dbsadmin2025';

// ── MIDDLEWARE ─────────────────────────────────
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(__dirname));

// ── MONGODB ────────────────────────────────────
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ MongoDB connected'))
  .catch(err => console.error('❌ MongoDB error:', err));

// ── RATE LIMITING (in-memory) ──────────────────
const loginAttempts = new Map();
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW = 15 * 60 * 1000;

function checkRateLimit(key) {
  const now = Date.now();
  const attempts = loginAttempts.get(key);
  if (!attempts) return { allowed: true };
  const recent = attempts.filter(t => now - t < RATE_LIMIT_WINDOW);
  loginAttempts.set(key, recent);
  if (recent.length >= RATE_LIMIT_MAX) {
    const oldest = recent[0];
    const unlockIn = Math.ceil((RATE_LIMIT_WINDOW - (now - oldest)) / 60);
    return { allowed: false, unlockIn };
  }
  return { allowed: true };
}
function recordAttempt(key) {
  const attempts = loginAttempts.get(key) || [];
  attempts.push(Date.now());
  loginAttempts.set(key, attempts);
}
function clearAttempts(key) { loginAttempts.delete(key); }

// ── SCHEMA ─────────────────────────────────────
const UserSchema = new mongoose.Schema({
  name:      { type: String, required: true },
  username:  { type: String, required: true, unique: true, lowercase: true, trim: true },
  password:  { type: String, required: true },
  startDate: { type: String, required: true }, // YYYY-MM-DD
  endDate:   { type: String, required: true }, // YYYY-MM-DD
  suspended: { type: Boolean, default: false },
  lastLogin: { type: Date },
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', UserSchema);

// ── HELPERS ────────────────────────────────────
function today() {
  return new Date().toISOString().split('T')[0]; // YYYY-MM-DD
}

function isSubscriptionActive(user) {
  const now = today();
  return now >= user.startDate && now <= user.endDate;
}

// ── MIDDLEWARE: AUTH ───────────────────────────
function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer '))
    return res.status(401).json({ error: 'No token' });
  try {
    const decoded = jwt.verify(header.split(' ')[1], JWT_SECRET);
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// ── MIDDLEWARE: ADMIN ──────────────────────────
function adminAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Basic '))
    return res.status(401).json({ error: 'Admin auth required' });
  try {
    const b64 = header.split(' ')[1];
    const [user, pass] = Buffer.from(b64, 'base64').toString().split(':');
    if (user !== ADMIN_USER || pass !== ADMIN_PASS)
      return res.status(403).json({ error: 'Invalid admin credentials' });
    next();
  } catch {
    return res.status(401).json({ error: 'Bad admin auth' });
  }
}

// ── MIDDLEWARE: CHECK EXPIRY ───────────────────
async function checkExpiry(req, res, next) {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (user.suspended) return res.status(403).json({ error: 'Account suspended' });
    if (!isSubscriptionActive(user))
      return res.status(403).json({ error: 'Subscription expired', expired: true });
    next();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

// ═══════════════════════════════════════════════
// AUTH ROUTES
// ═══════════════════════════════════════════════

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: 'Username and password required' });

    const key = username.toLowerCase().trim();

    // Rate limit check
    const rl = checkRateLimit(key);
    if (!rl.allowed)
      return res.status(429).json({ error: `Too many attempts. Try again in ${rl.unlockIn} minutes.` });

    const user = await User.findOne({ username: key });
    if (!user) {
      recordAttempt(key);
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      recordAttempt(key);
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    if (user.suspended)
      return res.status(403).json({ error: 'Account suspended. Contact your administrator.' });

    if (!isSubscriptionActive(user))
      return res.status(403).json({
        error: 'Subscription expired. Contact your administrator.',
        expired: true,
        endDate: user.endDate
      });

    clearAttempts(key);
    await User.findByIdAndUpdate(user._id, { lastLogin: new Date() });

    const token = jwt.sign(
      { id: user._id, username: user.username, name: user.name },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        username: user.username,
        startDate: user.startDate,
        endDate: user.endDate
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/auth/me -- verify token and check subscription still active
app.get('/api/auth/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (user.suspended) return res.status(403).json({ error: 'Account suspended' });
    if (!isSubscriptionActive(user))
      return res.status(403).json({ error: 'Subscription expired', expired: true, endDate: user.endDate });
    res.json({
      id: user._id,
      name: user.name,
      username: user.username,
      startDate: user.startDate,
      endDate: user.endDate,
      lastLogin: user.lastLogin
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══════════════════════════════════════════════
// ADMIN: USER MANAGEMENT
// ═══════════════════════════════════════════════

// POST /api/users -- create user
app.post('/api/users', adminAuth, async (req, res) => {
  try {
    const { name, username, password, startDate, endDate } = req.body;
    if (!name || !username || !password || !startDate || !endDate)
      return res.status(400).json({ error: 'name, username, password, startDate, endDate all required' });

    const exists = await User.findOne({ username: username.toLowerCase().trim() });
    if (exists) return res.status(409).json({ error: 'Username already taken' });

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      username: username.toLowerCase().trim(),
      password: hashed,
      startDate,
      endDate
    });

    res.json({
      id: user._id,
      name: user.name,
      username: user.username,
      startDate: user.startDate,
      endDate: user.endDate,
      suspended: user.suspended,
      createdAt: user.createdAt
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/users -- list all users
app.get('/api/users', adminAuth, async (req, res) => {
  try {
    const users = await User.find().select('-password').sort({ createdAt: -1 });
    const now = today();
    res.json(users.map(u => ({
      id: u._id,
      name: u.name,
      username: u.username,
      startDate: u.startDate,
      endDate: u.endDate,
      suspended: u.suspended,
      lastLogin: u.lastLogin,
      createdAt: u.createdAt,
      active: !u.suspended && now >= u.startDate && now <= u.endDate
    })));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/users/:id -- update user
app.put('/api/users/:id', adminAuth, async (req, res) => {
  try {
    const { name, startDate, endDate, suspended, password } = req.body;
    const update = {};
    if (name !== undefined) update.name = name;
    if (startDate !== undefined) update.startDate = startDate;
    if (endDate !== undefined) update.endDate = endDate;
    if (suspended !== undefined) update.suspended = suspended;
    if (password) update.password = await bcrypt.hash(password, 10);

    const user = await User.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).select('-password');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/users/:id -- remove user
app.delete('/api/users/:id', adminAuth, async (req, res) => {
  try {
    await User.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── HEALTH CHECK ───────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ── START ──────────────────────────────────────
app.listen(PORT, () => console.log(`🚀 DB Schematic API running on port ${PORT}`));
