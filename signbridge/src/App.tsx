import { useEffect, useState } from 'react';
import { fetchCurrentUser, logOut, loadSavedRole, saveRole, type AuthUser } from './lib/auth';
import AuthGate from './components/AuthGate';
import Lobby from './components/Lobby';
import LiveStudio from './components/LiveStudio';

function roomFromUrl(): string | null {
  const code = new URLSearchParams(window.location.search).get('room');
  return code ? code.toUpperCase().replace(/[^A-Z0-9_-]/g, '') : null;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [role, setRole] = useState<'signer' | 'speaker'>(loadSavedRole());
  const [roomCode, setRoomCode] = useState<string | null>(roomFromUrl());
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    fetchCurrentUser().then((u) => {
      setUser(u);
      setBooting(false);
    });
  }, []);

  function enterRoom(code: string) {
    history.replaceState(null, '', `?room=${code}`);
    setRoomCode(code);
  }

  function leaveRoom() {
    history.replaceState(null, '', window.location.pathname);
    setRoomCode(null);
  }

  function changeRole(r: 'signer' | 'speaker') {
    saveRole(r);
    setRole(r);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 font-semibold">
        Loading SignBridge…
      </div>
    );
  }

  if (!user) return <AuthGate onReady={setUser} />;

  if (!roomCode) {
    return (
      <Lobby
        user={user}
        role={role}
        onRoleChange={changeRole}
        onEnterRoom={enterRoom}
        onLogout={async () => {
          try { await logOut(); } catch {}
          setUser(null);
        }}
      />
    );
  }

  return (
    <LiveStudio
      key={roomCode}
      user={user}
      role={role}
      roomCode={roomCode}
      onLeave={leaveRoom}
      onLogout={async () => {
        try { await logOut(); } catch {}
        leaveRoom();
        setUser(null);
      }}
    />
  );
}
