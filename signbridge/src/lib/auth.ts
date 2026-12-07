// Google login (Google Identity Services) + server session. No Firebase.

export type AuthUser = {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
};

export async function getAuthConfig(): Promise<{ clientId: string }> {
  const res = await fetch('/api/auth/config');
  if (!res.ok) throw new Error('Could not load auth config');
  return res.json();
}

// Google se mila ID token server ko bhejo, server verify karke cookie session banata hai
export async function loginWithGoogleCredential(credential: string): Promise<AuthUser> {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ credential }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Google sign-in failed');
  return data.user as AuthUser;
}

// Page refresh par purana session wapas lao
export async function fetchCurrentUser(): Promise<AuthUser | null> {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.user as AuthUser) || null;
  } catch {
    return null;
  }
}

export async function logOut(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export function loadSavedRole(): 'signer' | 'speaker' {
  try {
    return localStorage.getItem('sb_role') === 'speaker' ? 'speaker' : 'signer';
  } catch {
    return 'signer';
  }
}

export function saveRole(role: 'signer' | 'speaker') {
  try {
    localStorage.setItem('sb_role', role);
  } catch {}
}

// ---------- Conversation history (Supabase, server ke zariye) ----------
export type HistoryRoom = {
  roomCode: string;
  lastJoinedAt: string;
  messageCount: number;
  lastText: string;
  lastSender: string;
};

export type HistoryMessage = {
  id: string;
  senderName: string;
  senderRole: 'signer' | 'speaker';
  kind: string;
  text: string;
  timestamp: number;
};

export async function fetchHistory(): Promise<{ rooms: HistoryRoom[]; saving: boolean; error?: string }> {
  try {
    const res = await fetch('/api/history', { credentials: 'same-origin' });
    if (!res.ok) return { rooms: [], saving: false, error: `Server returned ${res.status}` };
    return res.json();
  } catch {
    return { rooms: [], saving: false, error: 'Could not reach the server' };
  }
}

export async function fetchRoomMessages(roomCode: string): Promise<HistoryMessage[]> {
  try {
    const res = await fetch(`/api/history/${encodeURIComponent(roomCode)}`, { credentials: 'same-origin' });
    if (!res.ok) return [];
    const data = await res.json();
    return data.messages || [];
  } catch {
    return [];
  }
}

export function newRoomCode(): string {
  return `SB-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}
