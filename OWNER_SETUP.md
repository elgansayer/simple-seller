# Simple Seller — Owner Setup Guide

This guide is for the person who looks after the Simple Seller app. The seller never needs to see or configure these settings.

## 1. Firebase & Google Sign-In

- **Firebase Project ID**: `neptune-bomberman`
- **Firestore Database ID**: `ai-studio-01c939f1-df80-4f4f-b1c2-9fadeb9e8cb9`
- **Security Rules**: Deployed from `firestore.rules` (per-user verified owner isolation under `/users/{userId}/...`). Always review rules in the Firebase Console before sharing broadly.
- **Authorised Domains**: Ensure both your AI Studio preview domain (`ais-dev-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app`) and shared/deployed domain (`ais-pre-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app`) are listed under Firebase Console → Authentication → Settings → Authorised domains.
- **Private Photo Storage**: Uploaded photos are stored privately on the app server under `data/private-photos/<uid>/` with ownership checks on `/api/photos/:photoId`. If you later migrate to Firebase Cloud Storage for multi-instance Cloud Run deployments, note that Firebase Cloud Storage requires the Blaze billing plan.

## 2. Server Secrets (`Settings > Secrets` in AI Studio)

Keep all real secrets in server secret storage only (never in client code or `.env.example`):

- `GEMINI_API_KEY` — Managed automatically by AI Studio.
- `GEMINI_LISTING_MODEL` — Optional override (defaults to `gemini-4-neon`).
- `EBAY_ENVIRONMENT` — Set to `sandbox` while testing, or `production` for real eBay UK listings.
- `EBAY_CLIENT_ID` — From your eBay Developer Portal keyset.
- `EBAY_CLIENT_SECRET` — From your eBay Developer Portal keyset.
- `EBAY_RUNAME` — The eBay OAuth Redirect URL Name (RuName) whose Auth Accepted URL points to your callback URL below.
- `EBAY_VERIFICATION_TOKEN` — Any 32–80 character token (letters, numbers, `_`, `-`) shared with eBay Alerts & Notifications for Marketplace Account Deletion compliance.

## 3. eBay Developer App Callback & Compliance URLs

In the eBay Developer Portal (`https://developer.ebay.com/my/keys` → User Tokens → Get a Token from eBay via Your Application), register your RuName with the exact callback URLs:

- **Development Callback URL**: `https://ais-dev-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app/auth/callback`
- **Shared / Deployed Callback URL**: `https://ais-pre-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app/auth/callback`

In **Alerts & Notifications → Marketplace Account Deletion** (required for Production compliance), set the HTTPS notification endpoint to:

- **Development Deletion Endpoint**: `https://ais-dev-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app/api/ebay/account-deletion`
- **Shared / Deployed Deletion Endpoint**: `https://ais-pre-ug3rolab2dkly6sxgryzxg-286726243243.us-west2.run.app/api/ebay/account-deletion`

## 4. Vinted Capability

Personal Vinted accounts use assisted handoff (copy title/description, save/share photos, paste listing link). Do not add browser scraping or password collection.

## 5. Costs & Limits

- Hosting, Firestore usage beyond free allowances, and Gemini API calls may incur charges.
- Built-in daily per-user generation limits (`40/day` signed-in, `12/day` anonymous practice) help bound AI spend, but Google Cloud budget alerts do not automatically enforce a hard spending cap — configure billing alerts in Google Cloud Console if using a paid billing account.
