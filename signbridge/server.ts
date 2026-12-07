import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type UserRole = 'signer' | 'speaker';

interface Participant {
  clientId: string;
  uid: string;
  displayName: string;
  role: UserRole;
  joinedAt: number;
}

interface RoomMessage {
  id: string;
  senderClientId: string;
  senderName: string;
  senderRole: UserRole;
  kind: 'sign' | 'speech' | 'quick_reply';
  text: string;
  urduLabel?: string;
  confidence?: number;
  source?: 'builtin' | 'trained' | 'speech';
  latencyMs?: number;
  signTokens?: string[];
  timestamp: number;
}

interface RoomAnalytics {
  totalMessages: number;
  signCount: number;
  speechCount: number;
  avgConfidence: number;
  avgLatencyMs: number;
  signFrequency: Record<string, number>;
}

interface RoomState {
  roomCode: string;
  clients: Map<string, { ws: WebSocket; participant: Participant }>;
  messages: RoomMessage[];
  analytics: RoomAnalytics;
  confidenceSum: number;
  confidenceCount: number;
  latencySum: number;
  latencyCount: number;
  hydrated?: Promise<void>;
}


// ---------------- Google Auth (no Firebase) ----------------
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_COOKIE = 'sb_session';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

interface SessionUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
}

function signSession(user: SessionUser): string {
  const payload = Buffer.from(JSON.stringify({ user, exp: Date.now() + SESSION_MAX_AGE_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function readSession(token: string | undefined): SessionUser | null {
  if (!token || !SESSION_SECRET) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data.user as SessionUser;
  } catch {
    return null;
  }
}

function getCookie(req: { headers: { cookie?: string } }, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

function setSessionCookie(res: express.Response, token: string, maxAgeMs: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure}`
  );
}

function registerAuthRoutes(app: express.Express) {
  app.get('/api/auth/config', (_req, res) => {
    res.json({ clientId: GOOGLE_CLIENT_ID });
  });

  app.post('/api/auth/google', async (req, res) => {
    if (!GOOGLE_CLIENT_ID || !SESSION_SECRET) {
      return res.status(500).json({ error: 'Set GOOGLE_CLIENT_ID and SESSION_SECRET in the server .env file.' });
    }
    try {
      const credential = String(req.body?.credential || '');
      if (!credential) return res.status(400).json({ error: 'credential missing' });
      const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
      const p = ticket.getPayload();
      if (!p || !p.sub) return res.status(401).json({ error: 'Invalid Google token' });
      if (!p.email_verified) return res.status(401).json({ error: 'Google email is not verified' });
      const user: SessionUser = {
        uid: p.sub,
        displayName: p.name || p.email || 'User',
        email: p.email || '',
        photoURL: p.picture || null,
      };
      setSessionCookie(res, signSession(user), SESSION_MAX_AGE_MS);
      res.json({ user });
    } catch (e) {
      console.error('Google token verify failed:', e);
      res.status(401).json({ error: 'Could not verify Google token' });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = readSession(getCookie(req, SESSION_COOKIE));
    res.json({ user });
  });

  app.post('/api/auth/logout', (_req, res) => {
    setSessionCookie(res, '', 0);
    res.json({ ok: true });
  });
}
// ------------------------------------------------------------


// ---------------- Supabase (conversation history) ----------------
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';
const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
if (!supabase) console.warn('Supabase not configured: conversations will NOT be saved (set SUPABASE_URL & SUPABASE_KEY).');

async function dbSaveMessage(roomCode: string, uid: string, m: RoomMessage) {
  if (!supabase) return;
  const { error } = await supabase.from('messages').upsert(
    {
      id: m.id,
      room_code: roomCode,
      sender_uid: uid,
      sender_name: m.senderName,
      sender_role: m.senderRole,
      kind: m.kind,
      text: m.text,
      urdu_label: m.urduLabel ?? null,
      confidence: m.confidence ?? null,
      source: m.source ?? null,
      latency_ms: m.latencyMs ?? null,
      sign_tokens: m.signTokens ?? null,
      created_at: new Date(m.timestamp).toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) console.error('Supabase save message failed:', error.message);
}

async function dbTouchMember(roomCode: string, p: Participant) {
  if (!supabase) return;
  const { error } = await supabase.from('room_members').upsert(
    {
      room_code: roomCode,
      uid: p.uid,
      display_name: p.displayName,
      role: p.role,
      last_joined_at: new Date().toISOString(),
    },
    { onConflict: 'room_code,uid' }
  );
  if (error) console.error('Supabase save member failed:', error.message);
}

function rowToMessage(r: any): RoomMessage {
  return {
    id: r.id,
    senderClientId: `db-${r.sender_uid || 'x'}`,
    senderName: r.sender_name || 'User',
    senderRole: r.sender_role === 'speaker' ? 'speaker' : 'signer',
    kind: r.kind === 'speech' || r.kind === 'quick_reply' ? r.kind : 'sign',
    text: r.text,
    urduLabel: r.urdu_label ?? undefined,
    confidence: r.confidence ?? undefined,
    source: r.source ?? undefined,
    latencyMs: r.latency_ms ?? undefined,
    signTokens: r.sign_tokens ?? undefined,
    timestamp: Date.parse(r.created_at) || Date.now(),
  };
}

async function dbLoadMessages(roomCode: string, limit = 200): Promise<RoomMessage[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('room_code', roomCode)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('Supabase load messages failed:', error.message);
    return [];
  }
  return (data || []).reverse().map(rowToMessage);
}

// Server restart ya naye join par purani baatein wapas memory mein lao
async function hydrateRoom(room: RoomState) {
  const old = await dbLoadMessages(room.roomCode);
  if (!old.length) return;
  const known = new Set(room.messages.map((m) => m.id));
  const fresh = old.filter((m) => !known.has(m.id));
  room.messages = [...fresh, ...room.messages].slice(-200);
  const a = room.analytics;
  for (const m of fresh) {
    a.totalMessages += 1;
    if (m.kind === 'sign') {
      a.signCount += 1;
      a.signFrequency[m.text] = (a.signFrequency[m.text] || 0) + 1;
    } else {
      a.speechCount += 1;
    }
    if (typeof m.confidence === 'number') {
      room.confidenceSum += m.confidence;
      room.confidenceCount += 1;
    }
    if (typeof m.latencyMs === 'number') {
      room.latencySum += m.latencyMs;
      room.latencyCount += 1;
    }
  }
  if (room.confidenceCount) a.avgConfidence = Number((room.confidenceSum / room.confidenceCount).toFixed(4));
  if (room.latencyCount) a.avgLatencyMs = Math.round(room.latencySum / room.latencyCount);
}

function cleanRoomCode(v: unknown) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

function registerHistoryRoutes(app: express.Express) {
  // Browser mein /api/db-check kholein: Supabase ka exact haal dikhata hai
  app.get('/api/db-check', async (_req, res) => {
    const out: any = {
      urlSet: !!SUPABASE_URL,
      keySet: !!SUPABASE_KEY,
      url: SUPABASE_URL || null,
      keyPrefix: SUPABASE_KEY ? SUPABASE_KEY.slice(0, 15) + '...' : null,
    };
    if (!supabase) return res.json({ ...out, ok: false, problem: 'SUPABASE_URL or SUPABASE_KEY missing in .env (or server not restarted)' });
    for (const table of ['messages', 'room_members']) {
      const { error } = await supabase.from(table).select('*', { head: true, count: 'exact' }).limit(1);
      out[table] = error ? { ok: false, error: error.message, code: (error as any).code } : { ok: true };
    }
    out.ok = out.messages.ok && out.room_members.ok;
    res.json(out);
  });

  // Is user ki purani conversations ki list
  app.get('/api/history', async (req, res) => {
    const user = readSession(getCookie(req, SESSION_COOKIE));
    if (!user) return res.status(401).json({ error: 'Login required' });
    if (!supabase) return res.json({ rooms: [], saving: false, error: 'SUPABASE_URL / SUPABASE_KEY not found by the server (check .env and restart the server)' });

    const { data: members, error } = await supabase
      .from('room_members')
      .select('room_code,last_joined_at')
      .eq('uid', user.uid)
      .order('last_joined_at', { ascending: false })
      .limit(30);
    if (error) {
      console.error('Supabase history failed:', error.message);
      return res.json({ rooms: [], saving: false, error: error.message });
    }
    const codes = (members || []).map((m: any) => m.room_code);
    if (!codes.length) return res.json({ rooms: [], saving: true });

    const { data: msgs } = await supabase
      .from('messages')
      .select('room_code,text,sender_name,created_at')
      .in('room_code', codes)
      .order('created_at', { ascending: false })
      .limit(1000);

    const info = new Map<string, { count: number; lastText: string; lastSender: string; lastAt: string }>();
    for (const m of msgs || []) {
      const cur = info.get(m.room_code);
      if (!cur) info.set(m.room_code, { count: 1, lastText: m.text, lastSender: m.sender_name, lastAt: m.created_at });
      else cur.count += 1;
    }
    res.json({
      saving: true,
      rooms: (members || []).map((m: any) => ({
        roomCode: m.room_code,
        lastJoinedAt: m.last_joined_at,
        messageCount: info.get(m.room_code)?.count || 0,
        lastText: info.get(m.room_code)?.lastText || '',
        lastSender: info.get(m.room_code)?.lastSender || '',
      })),
    });
  });

  // Ek room ki poori baat-cheet (sirf us ke liye jo us room mein shamil raha)
  app.get('/api/history/:room', async (req, res) => {
    const user = readSession(getCookie(req, SESSION_COOKIE));
    if (!user) return res.status(401).json({ error: 'Login required' });
    if (!supabase) return res.json({ messages: [] });
    const roomCode = cleanRoomCode(req.params.room);
    const { data: member } = await supabase
      .from('room_members')
      .select('uid')
      .eq('room_code', roomCode)
      .eq('uid', user.uid)
      .maybeSingle();
    if (!member) return res.status(403).json({ error: 'You are not a member of this room' });
    const messages = await dbLoadMessages(roomCode, 500);
    res.json({ messages });
  });
}
// ------------------------------------------------------------

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomCode: string): RoomState {
  const normalized = roomCode.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  let room = rooms.get(normalized);
  if (!room) {
    room = {
      roomCode: normalized,
      clients: new Map(),
      messages: [],
      analytics: {
        totalMessages: 0,
        signCount: 0,
        speechCount: 0,
        avgConfidence: 0,
        avgLatencyMs: 0,
        signFrequency: {},
      },
      confidenceSum: 0,
      confidenceCount: 0,
      latencySum: 0,
      latencyCount: 0,
    };
    rooms.set(normalized, room);
  }
  return room;
}

function listParticipants(room: RoomState): Participant[] {
  return Array.from(room.clients.values()).map((c) => c.participant);
}

function broadcastToRoom(room: RoomState, payload: unknown, excludeClientId?: string) {
  const encoded = JSON.stringify(payload);
  for (const [cid, entry] of room.clients.entries()) {
    if (excludeClientId && cid === excludeClientId) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(encoded);
    }
  }
}

function sendToClient(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '1mb' }));
  registerAuthRoutes(app);
  registerHistoryRoutes(app);

  // Serve MediaPipe WASM files locally so hand tracking starts reliably offline/in iframes
  app.use(
    '/mediapipe/wasm',
    express.static(path.join(__dirname, 'node_modules/@mediapipe/tasks-vision/wasm'))
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      activeRooms: rooms.size,
      timestamp: Date.now(),
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const sessionUser = readSession(getCookie(req, SESSION_COOKIE));
    let activeRoomCode: string | null = null;
    let activeClientId: string | null = null;

    ws.on('message', async (raw) => {
      let data: Record<string, any>;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const type = String(data.type || '');

      if (type === 'room:join') {
        const roomCode = String(data.roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        const clientId = String(data.clientId || '').trim().slice(0, 64);
        if (!sessionUser) {
          sendToClient(ws, { type: 'auth:required' });
          return;
        }
        // Identity hamesha server ki verified session se aati hai, client se nahi
        const uid = sessionUser.uid;
        const displayName = (sessionUser.displayName || 'Participant').slice(0, 80);
        const role: UserRole = data.role === 'speaker' ? 'speaker' : 'signer';

        if (!roomCode || !clientId || !uid) return;

        // Leave previous room if switching
        if (activeRoomCode && activeClientId) {
          const prevRoom = rooms.get(activeRoomCode);
          if (prevRoom) {
            prevRoom.clients.delete(activeClientId);
            broadcastToRoom(prevRoom, {
              type: 'room:presence',
              participants: listParticipants(prevRoom),
            });
          }
        }

        const room = getOrCreateRoom(roomCode);
        if (!room.hydrated) room.hydrated = hydrateRoom(room).catch((e) => console.error('hydrate failed', e));
        await room.hydrated;
        activeRoomCode = room.roomCode;
        activeClientId = clientId;

        const participant: Participant = {
          clientId,
          uid,
          displayName,
          role,
          joinedAt: Date.now(),
        };

        room.clients.set(clientId, { ws, participant });
        void dbTouchMember(room.roomCode, participant);

        // Send full authoritative initial state to joining client
        sendToClient(ws, {
          type: 'room:state',
          roomCode: room.roomCode,
          participants: listParticipants(room),
          messages: room.messages.slice(-80),
          analytics: room.analytics,
        });

        // Notify everyone else of presence update
        broadcastToRoom(
          room,
          {
            type: 'room:presence',
            participants: listParticipants(room),
          },
          clientId
        );
        return;
      }

      if (!activeRoomCode || !activeClientId) return;
      const room = rooms.get(activeRoomCode);
      if (!room) return;
      const entry = room.clients.get(activeClientId);
      if (!entry) return;

      if (type === 'role:switch') {
        const nextRole: UserRole = data.role === 'speaker' ? 'speaker' : 'signer';
        entry.participant.role = nextRole;
        broadcastToRoom(room, {
          type: 'room:presence',
          participants: listParticipants(room),
        });
        return;
      }

      if (type === 'message:send') {
        const msgId = String(data.id || '').slice(0, 80);
        const text = String(data.text || '').trim().slice(0, 300);
        if (!msgId || !text) return;

        // Idempotency guard against duplicate deliveries
        if (room.messages.some((m) => m.id === msgId)) return;

        const kind: RoomMessage['kind'] =
          data.kind === 'speech' || data.kind === 'quick_reply' ? data.kind : 'sign';

        const confidence =
          typeof data.confidence === 'number'
            ? Math.max(0, Math.min(1, data.confidence))
            : undefined;
        const latencyMs =
          typeof data.latencyMs === 'number'
            ? Math.max(0, Math.min(60000, data.latencyMs))
            : undefined;

        const message: RoomMessage = {
          id: msgId,
          senderClientId: activeClientId,
          senderName: entry.participant.displayName,
          senderRole: entry.participant.role,
          kind,
          text,
          urduLabel: typeof data.urduLabel === 'string' ? data.urduLabel.slice(0, 120) : undefined,
          confidence,
          source:
            data.source === 'trained' || data.source === 'speech' ? data.source : 'builtin',
          latencyMs,
          signTokens: Array.isArray(data.signTokens)
            ? data.signTokens.slice(0, 16).map((t: unknown) => String(t).slice(0, 40))
            : undefined,
          timestamp: Date.now(),
        };

        room.messages.push(message);
        void dbSaveMessage(room.roomCode, entry.participant.uid, message);
        if (room.messages.length > 200) {
          room.messages.shift();
        }

        // Update authoritative server-side analytics
        room.analytics.totalMessages += 1;
        if (kind === 'sign') {
          room.analytics.signCount += 1;
          room.analytics.signFrequency[text] = (room.analytics.signFrequency[text] || 0) + 1;
        } else {
          room.analytics.speechCount += 1;
        }

        if (typeof confidence === 'number') {
          room.confidenceSum += confidence;
          room.confidenceCount += 1;
          room.analytics.avgConfidence = Number(
            (room.confidenceSum / room.confidenceCount).toFixed(4)
          );
        }

        if (typeof latencyMs === 'number') {
          room.latencySum += latencyMs;
          room.latencyCount += 1;
          room.analytics.avgLatencyMs = Math.round(room.latencySum / room.latencyCount);
        }

        broadcastToRoom(room, {
          type: 'message:added',
          message,
          analytics: room.analytics,
        });
        return;
      }

      if (type === 'speech:interim') {
        const text = String(data.text || '').slice(0, 300);
        broadcastToRoom(
          room,
          {
            type: 'speech:interim',
            senderClientId: activeClientId,
            senderName: entry.participant.displayName,
            text,
            timestamp: Date.now(),
          },
          activeClientId
        );
        return;
      }

      if (type === 'landmarks:frame') {
        if (!Array.isArray(data.hands)) return;
        broadcastToRoom(
          room,
          {
            type: 'landmarks:frame',
            senderClientId: activeClientId,
            senderRole: entry.participant.role,
            hands: data.hands.slice(0, 2),
            detectedWord: typeof data.detectedWord === 'string' ? data.detectedWord.slice(0, 80) : '',
            timestamp: Date.now(),
          },
          activeClientId
        );
        return;
      }

      if (type === 'webrtc:signal') {
        const targetClientId = String(data.targetClientId || '');
        const target = room.clients.get(targetClientId);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          sendToClient(target.ws, {
            type: 'webrtc:signal',
            fromClientId: activeClientId,
            signal: data.signal,
          });
        }
        return;
      }
    });

    ws.on('close', () => {
      if (!activeRoomCode || !activeClientId) return;
      const room = rooms.get(activeRoomCode);
      if (!room) return;
      room.clients.delete(activeClientId);
      if (room.clients.size === 0) {
        // Keep room messages/analytics cached briefly for reconnects, or clean up if empty > 30m
        setTimeout(() => {
          const current = rooms.get(activeRoomCode!);
          if (current && current.clients.size === 0) {
            rooms.delete(activeRoomCode!);
          }
        }, 30 * 60 * 1000);
      } else {
        broadcastToRoom(room, {
          type: 'room:presence',
          participants: listParticipants(room),
        });
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SignBridge server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
