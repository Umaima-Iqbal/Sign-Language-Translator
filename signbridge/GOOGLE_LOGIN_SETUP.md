# Google Login Setup (Firebase ke baghair)

1. Google Cloud Console mein OAuth Client ID banayein (Web application).
   Authorized JavaScript origins: http://localhost:3000
2. `.env.example` ko copy karke `.env` banayein aur GOOGLE_CLIENT_ID, SESSION_SECRET, GEMINI_API_KEY bharein.
3. Terminal mein:
   npm install --legacy-peer-deps
   npm run dev
4. http://localhost:3000 kholein (127.0.0.1 nahi, kyunke wo origin add nahi hai).

SESSION_SECRET random banane ke liye:
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

Deploy karein to apna domain (https://...) Authorized JavaScript origins mein add karein.
