# Simple Seller — Integrations & Capability Matrix

Checked: 11 December 2026

| Integration | Mode | Access Requirements | Implemented Capabilities | Status |
| --- | --- | --- | --- | --- |
| **Firebase Auth (Google)** | Direct | Provisioned AI Studio Firebase project (`neptune-bomberman`), Google Sign-In enabled | Sign in (popup + mobile redirect fallback), sign out, server-side ID token verification (`server/authVerify.ts`) | Implemented & verified |
| **Cloud Firestore** | Direct | Provisioned database `ai-studio-01c939f1-df80-4f4f-b1c2-9fadeb9e8cb9` | Per-user settings, shared editable listing instructions + version history, items, per-marketplace listing records, immutable reviewed snapshots, Zero-Trust `firestore.rules` deployed | Implemented & rules deployed |
| **Gemini Multimodal Drafting (`@google/genai`)** | Direct (server-side) | `GEMINI_API_KEY` (paid key via AI Studio) and `GEMINI_LISTING_MODEL` (default `gemini-4-neon`) | Multimodal photo + notes structured listing generation with live Google Search UK pricing, strict JSON schema, prompt-injection separation, and daily per-user quota | Implemented |
| **eBay UK (Trading API + OAuth 2.0)** | Direct (when configured) / Assisted fallback | Owner registers eBay Developer app (`EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_RUNAME`, `EBAY_ENVIRONMENT`, `EBAY_VERIFICATION_TOKEN`) | Browser-bound CSRF OAuth popup flow, Identity check, `AddFixedPriceItem` (with 32-char `UUID` idempotency), `GetItem` status reconciliation, `EndFixedPriceItem` removal, and Marketplace Account Deletion compliance webhook (`/api/ebay/account-deletion`) | Implemented; **needs owner eBay Developer credentials** for live/sandbox calls |
| **Vinted UK (Personal)** | Assisted | Ordinary personal Vinted UK account | Prepared title/description copy buttons (with clipboard fallback), ordered photo download & native share, Open Vinted UK, domain-validated link saving (`Confirmed by you`), and manual removal task on Mark sold | Implemented & verified |
| **Vinted Pro** | Restricted | Approved, allowlisted Vinted Pro business partnership | Not enabled; no scraping, cookies or password automation | Intentionally disabled without official approval |
| **Depop / Facebook Marketplace / Gumtree** | Assisted | Ordinary personal accounts | Hidden under "Add another marketplace"; uses the same honest assisted handoff and domain-validated link saving | Implemented |

## eBay API Family Decision

Simple Seller uses the **eBay Trading API (`AddFixedPriceItem`, `EndFixedPriceItem`, `GetItem`)** rather than the Inventory API because Trading API listings created for personal occasional sellers remain editable both inside Simple Seller and directly on eBay.co.uk / the eBay mobile app, avoiding Inventory API revision locks.

## References

- eBay OAuth Authorisation: https://developer.ebay.com/api-docs/static/oauth-authorization-code-grant.html
- eBay Trading API `AddFixedPriceItem`: https://developer.ebay.com/DevZone/XML/docs/Reference/ebay/AddFixedPriceItem.html
- Vinted UK Terms: https://www.vinted.co.uk/terms-and-conditions
- Vinted Pro Integration: https://pro-docs.svc.vinted.com/
- Gemini Structured Output: https://ai.google.dev/gemini-api/docs/structured-output
