import { useEffect, useState } from 'react';
import { GoogleOAuthProvider, GoogleLogin } from '@react-oauth/google';
import { getAuthConfig, loginWithGoogleCredential, type AuthUser } from '../lib/auth';
import BrandLogo from './BrandLogo';

type Props = { onReady: (user: AuthUser) => void };

export default function AuthGate({ onReady }: Props) {
  const [clientId, setClientId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getAuthConfig()
      .then((c) => {
        if (!c.clientId) setErr('GOOGLE_CLIENT_ID is not set on the server. Check your .env file.');
        else setClientId(c.clientId);
      })
      .catch((e) => setErr(e.message));
  }, []);

  async function handleSuccess(credential?: string) {
    if (!credential) return setErr('No token received from Google. Please try again.');
    setLoading(true);
    setErr(null);
    try {
      onReady(await loginWithGoogleCredential(credential));
    } catch (e: any) {
      setErr(e?.message || 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-5">
      <div className="glass-card max-w-md w-full p-8 text-center space-y-7">
        <div className="flex justify-center">
          <BrandLogo size={72} />
        </div>
        <div className="space-y-2">
          <h1 className="text-3xl font-extrabold tracking-tight">SignBridge</h1>
          <p className="text-slate-500">
            Real-time conversation between <b>sign language</b> and <b>spoken language</b>.
          </p>
        </div>

        <ul className="text-left text-sm space-y-3">
          {[
            ['👋', 'Your camera turns signs into text'],
            ['🎤', 'The other person speaks, you read it live'],
            ['💾', 'Your conversations are saved to your account'],
          ].map(([icon, text]) => (
            <li key={text} className="flex items-center gap-3 bg-white/70 border border-slate-200 rounded-2xl px-4 py-3">
              <span className="text-xl">{icon}</span>
              <span className="font-medium text-slate-700">{text}</span>
            </li>
          ))}
        </ul>

        {err && <p className="text-sm text-red-600 bg-red-50 rounded-xl p-3 text-left">{err}</p>}

        <div className="space-y-3">
          <div className="flex justify-center min-h-[44px]">
            {loading ? (
              <span className="text-sm text-slate-500">Signing in…</span>
            ) : clientId ? (
              <GoogleOAuthProvider clientId={clientId}>
                <GoogleLogin
                  onSuccess={(r) => handleSuccess(r.credential)}
                  onError={() => setErr('Google sign-in failed. Allow popups and try again.')}
                  text="continue_with"
                  shape="pill"
                  size="large"
                  width="300"
                />
              </GoogleOAuthProvider>
            ) : null}
          </div>
          <p className="text-xs text-slate-400">Sign in with your Google account to get started.</p>
        </div>
      </div>
    </div>
  );
}
