# The Founders

A professional social networking platform for founders, entrepreneurs, startup teams, and business professionals—combining LinkedIn-style professional networking, Instagram-style visual storytelling, realtime direct messaging, and a confidential startup Pitch Vault.

## Tech Stack

- **Frontend & BFF**: Next.js (App Router), TypeScript (strict), Tailwind CSS, Radix UI primitives
- **Backend & Data**: Supabase PostgreSQL, Supabase Auth (Email, Google, LinkedIn OIDC, GitHub, TOTP MFA), Supabase Storage, Supabase Realtime
- **Validation & Testing**: Zod, Vitest, ESLint, GitHub Actions CI & Secret Scanning

## Locally Implemented Scope

### Phase 1 — Foundation
- Feature-sliced modular App Router workspace with security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy) and Zod environment validation
- Responsive 3-breakpoint App Shell (desktop rail, tablet icon rail, mobile navigation, light/dark themes)
- Fail-closed PostgreSQL Row Level Security baseline, column-level privilege guards, and Storage folder-ownership policies (`migrations 0001–0004`)
- Initial unit tests, static RLS policy audit tests, and GitHub Actions CI + Secret Scanning workflows

### Phase 2 — Authentication, Profiles & Networking
- Email/password registration, login, logout, email verification, password reset, PKCE OAuth callback scaffolding, and TOTP MFA security controls
- 3-step Founder Onboarding wizard with live `@username` availability checks
- Public/private/connections-only Founder Profiles (`/u/[username]`), magic-byte validated avatar/cover uploads, career experience, education, skills, and endorsements
- Networking hub (`/network`) with follow/unfollow, connection requests (send, accept, reject, cancel, remove), suggested founders, paginated followers/following lists, bidirectional blocking, and notifications (`/notifications`) (`migrations 0005–0007`)

### Phase 3 — Social Feed & Engagement
- Authenticated personalized social feed (`/feed`), individual post views (`/posts/[postId]`), and saved posts (`/saved`) respecting profile privacy, connections, and blocks
- Post composer with multi-image private Storage uploads (`post-media`), magic-byte verification, immutable objects, and short-lived signed URLs
- Likes, threaded comments and replies, soft deletion, bookmarking, and content reporting (`migrations 0008–0010`)

### Phase 4 — Realtime Messaging & Pitch Vault
- 1:1 direct messaging (`/messages`, `/messages/[conversationId]`) with block-aware DM policy enforcement, cursor pagination, edit/soft-delete, read receipts, and server-verified private image attachments (`message-attachments`, 8 MB max)
- Private, conversation-scoped Realtime channels (`conversation:<uuid>`) for messages, read receipts, typing indicators, and conversation-local presence, plus user-scoped private inbox channels (`inbox:<userId>`) — no global presence channel and no unfiltered Realtime `DELETE` subscriptions
- Authenticated Pitch Vault (`/pitches`, `/pitches/new`, `/pitches/mine`, `/pitches/[pitchId]`, `/pitches/[pitchId]/edit`) with pitch lifecycle controls, private pitch deck uploads (`pitch-decks`, 15 MB PDF/image max, 5-document cap), short-lived audited signed download URLs, founder access grants/revocation/expiry, investor interest inquiries, and founder messaging integration (`migrations 0011–0014`)

## Database Migration Status

- **Migrations `0001`–`0010` and `supabase/seed.sql`**: Applied to the production Supabase project (Phases 1–3).
- **Phase 4 migrations `0011`, `0012`, `0013`, and `0014`**: Successfully applied sequentially (`0011` → `0012` → `0013` → `0014`) and verified on the production Supabase project. Phase 4 database implementation (messaging schema, Pitch Vault schema, RLS policies, private Realtime channel policies, RPCs, and private Storage buckets) is complete.
- **Migration history tracking**: Supabase CLI migration history (`supabase_migrations.schema_migrations`) has **not** been reconciled yet.
- **Deployment & verification status**: Live multi-account integration testing for Phase 4, GitHub repository push/deployment, and Vercel production deployment have **not** been completed yet.

## Local Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables (never commit `.env.local`)**
   ```bash
   cp .env.example .env.local
   ```
   Fill in your Supabase project values (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and optional server-only `SUPABASE_SERVICE_ROLE_KEY`). For multi-instance production deployments, configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for distributed rate limiting.

3. **Apply Supabase database migrations & seed skill taxonomy**
   Run the SQL migrations in `supabase/migrations/` in sequential order (`0001` through `0014`) via the Supabase CLI or Supabase SQL Editor, then optionally apply `supabase/seed.sql`.

4. **Configure OAuth Redirect URL (optional)**
   In Supabase Auth → URL Configuration, add:
   `http://localhost:3000/api/auth/callback` (and your production domain callback URL on Vercel).

5. **Run development server & verification suite**
   ```bash
   npm run dev
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```
