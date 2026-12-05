import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { StateError, StateStore } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_DATA_FILE = path.join(ROOT_DIR, 'data', 'state.json');

function loadEnvIfPresent() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore malformed .env and rely on process.env defaults.
    }
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function isPinValid(providedPin, expectedPin) {
  if (typeof providedPin !== 'string' || providedPin.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(sha256(providedPin), sha256(expectedPin));
}

export function createApp(options = {}) {
  const dataFile = options.dataFile || process.env.DATA_FILE || DEFAULT_DATA_FILE;
  const adminPin = String(options.adminPin || process.env.ADMIN_PIN || '1225');
  const store = new StateStore(dataFile);
  const sseClients = new Set();

  const app = express();
  app.use(express.json());
  app.use(express.static(PUBLIC_DIR));

  function broadcastState(state) {
    const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  }

  function requireAdmin(req, res, next) {
    const pin = req.get('x-admin-pin') ?? '';
    if (!isPinValid(pin, adminPin)) {
      return res.status(401).json({ error: 'Invalid admin PIN.' });
    }
    next();
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.getPublicState());
  });

  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(store.getPublicState())}\n\n`);

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.post('/api/admin/verify', (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : req.get('x-admin-pin') ?? '';
    if (!isPinValid(pin, adminPin)) {
      return res.status(401).json({ error: 'Incorrect PIN. Please try again.' });
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/action', requireAdmin, (req, res) => {
    try {
      const nextState = store.dispatch(req.body);
      broadcastState(nextState);
      res.json(nextState);
    } catch (err) {
      if (err instanceof StateError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({ error: 'Unexpected server error.' });
    }
  });

  app.get('/admin', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
  });

  return { app, store, sseClients };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  loadEnvIfPresent();
  const port = Number(process.env.PORT || 3000);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`Christmas Carols Tracker running at http://localhost:${port}`);
    console.log(`Admin panel available at http://localhost:${port}/admin`);
  });
}
