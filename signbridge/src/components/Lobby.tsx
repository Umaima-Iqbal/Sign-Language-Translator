import { useEffect, useState } from 'react';
import {
  fetchHistory,
  fetchRoomMessages,
  newRoomCode,
  type AuthUser,
  type HistoryMessage,
  type HistoryRoom,
} from '../lib/auth';
import BrandLogo from './BrandLogo';

type Role = 'signer' | 'speaker';

type Props = {
  user: AuthUser;
  role: Role;
  onRoleChange: (r: Role) => void;
  onEnterRoom: (code: string) => void;
  onLogout: () => void;
};

function timeAgo(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function Lobby({ user, role, onRoleChange, onEnterRoom, onLogout }: Props) {
  const [joinCode, setJoinCode] = useState('');
  const [rooms, setRooms] = useState<HistoryRoom[]>([]);
  const [saving, setSaving] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [openRoom, setOpenRoom] = useState<string | null>(null);
  const [openMsgs, setOpenMsgs] = useState<HistoryMessage[] | null>(null);

  useEffect(() => {
    fetchHistory().then((h) => {
      setRooms(h.rooms);
      setSaving(h.saving);
      setDbError(h.error || null);
      setLoadingHistory(false);
    });
  }, []);

  async function openHistory(code: string) {
    setOpenRoom(code);
    setOpenMsgs(null);
    setOpenMsgs(await fetchRoomMessages(code));
  }

  const firstName = (user.displayName || 'Dost').split(' ')[0];
  const cleanJoin = joinCode.toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  return (
    <div className="min-h-screen pb-10">
      <header className="px-4 py-3 flex items-center justify-between max-w-3xl mx-auto">
        <div className="flex items-center gap-3">
          <BrandLogo size={40} />
          <span className="font-extrabold text-lg">SignBridge</span>
        </div>
        <div className="flex items-center gap-3">
          {user.photoURL && <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="w-8 h-8 rounded-full" />}
          <button className="text-sm font-semibold text-slate-500 hover:text-slate-800" onClick={onLogout}>
            Sign out
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 space-y-5">
        <div className="pt-2">
          <h1 className="text-2xl font-extrabold">Welcome, {firstName} 👋</h1>
          <p className="text-slate-500">Three quick steps to start a conversation.</p>
        </div>

        {/* Step 1 */}
        <section className="glass-card p-5 space-y-3">
          <h2 className="font-extrabold">1. How do you communicate?</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {[
              ['signer', '🤟', 'I use sign language', 'The camera turns my signs into text'],
              ['speaker', '🎤', 'I speak', 'I will see the other person\'s signs as text'],
            ].map(([id, icon, title, sub]) => (
              <button
                key={id}
                type="button"
                onClick={() => onRoleChange(id as Role)}
                className={`text-left rounded-2xl border-2 p-4 transition ${
                  role === id ? 'border-violet-500 bg-violet-50 shadow' : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-2xl">{icon}</div>
                <div className="font-bold mt-1">{title}</div>
                <div className="text-xs text-slate-500">{sub}</div>
              </button>
            ))}
          </div>
        </section>

        {/* Step 2 */}
        <section className="glass-card p-5 space-y-4">
          <h2 className="font-extrabold">2. Start a conversation</h2>
          <button className="cta w-full text-lg py-4" onClick={() => onEnterRoom(newRoomCode())}>
            ➕ New conversation
          </button>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <div className="h-px flex-1 bg-slate-200" /> or <div className="h-px flex-1 bg-slate-200" />
          </div>
          <div className="flex gap-2">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="Enter a room code (e.g. SB-A1B2)"
              className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-violet-400 uppercase"
            />
            <button
              className="px-5 rounded-xl bg-slate-900 text-white font-bold text-sm disabled:opacity-40"
              disabled={cleanJoin.length < 3}
              onClick={() => onEnterRoom(cleanJoin)}
            >
              Join
            </button>
          </div>
          <p className="text-xs text-slate-400">
            After starting, tap "Invite" to copy a link and send it to the other person.
          </p>
        </section>

        {/* Step 3 */}
        <section className="glass-card p-5 space-y-3">
          <h2 className="font-extrabold">3. Past conversations</h2>
          {!saving && (
            <p className="text-sm bg-amber-50 text-amber-800 rounded-xl p-3">
              Database is not connected, so conversations are not being saved.
              {dbError && <><br /><b>Reason:</b> {dbError}</>}
            </p>
          )}
          {loadingHistory && <p className="text-sm text-slate-400">Loading…</p>}
          {!loadingHistory && saving && rooms.length === 0 && (
            <p className="text-sm text-slate-400">No conversations yet. Start your first one above!</p>
          )}
          <div className="space-y-2">
            {rooms.map((r) => (
              <button
                key={r.roomCode}
                onClick={() => openHistory(r.roomCode)}
                className="w-full text-left rounded-2xl border border-slate-200 bg-white hover:border-violet-300 p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-bold">{r.roomCode}</div>
                  <div className="text-xs text-slate-500 truncate">
                    {r.lastText ? `${r.lastSender}: ${r.lastText}` : 'No messages'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs text-slate-500">{timeAgo(r.lastJoinedAt)}</div>
                  <div className="text-xs font-bold text-violet-600">{r.messageCount} messages</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      </main>

      {openRoom && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setOpenRoom(null)}>
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <div className="font-extrabold">{openRoom}</div>
                <div className="text-xs text-slate-500">Past conversation</div>
              </div>
              <button className="text-2xl text-slate-400 px-2" onClick={() => setOpenRoom(null)} aria-label="Close">×</button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {openMsgs === null && <p className="text-sm text-slate-400">Loading…</p>}
              {openMsgs?.length === 0 && <p className="text-sm text-slate-400">No messages in this room.</p>}
              {openMsgs?.map((m) => {
                const mine = m.senderName === user.displayName;
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-4 py-2 ${mine ? 'bg-violet-600 text-white' : 'bg-slate-100'}`}>
                      <div className={`text-[10px] font-bold ${mine ? 'text-violet-200' : 'text-slate-400'}`}>
                        {m.senderName} · {m.kind === 'sign' ? '🤟 sign' : '🎤 voice'}
                      </div>
                      <div className="text-sm">{m.text}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="p-4 border-t border-slate-100">
              <button className="cta w-full" onClick={() => onEnterRoom(openRoom)}>
                Rejoin this room
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
