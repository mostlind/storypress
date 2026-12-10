# Things to do

## Done

- [x] Show Generate button inline in the chat, don't immediately jump to generation

## Highest priority — Character likeness & consistency

- [ ] Pass real character reference photos directly into beat & cover generation alongside the painted portrait (store `reference_photo_paths` per character on `characters`)
- [ ] Let users select from uploaded photos **and upload additional reference photos per character** on `/projects/[id]/characters` (upgrade `selectCharacterPhotos` to `medium` resolution and penalize sunglasses/obscured faces)
- [ ] Generate a 3-view character turnaround / multi-angle reference sheet (front, 3/4, smiling) as the internal identity anchor so angled poses stop drifting
- [ ] Strip speculative facial details (`glasses`, `beard`, etc.) from `extractCharacters` / portrait prompts when reference photos exist so the real photos are the sole source of facial truth

## Must-have before taking real payments

- [ ] Add a "Download eBook PDF" button on the project page for $7.99 digital buyers
- [ ] Harden account recovery & transactional emails (prompt anonymous buyers to confirm email / sign in, send "storybook ready" and order confirmation emails)
- [ ] Add a user-facing "Retry generation" button and support contact on the failed state (remove "Check the worker logs")
- [ ] Ensure prod Cloud Run reliability for background jobs (`min_instances = 1` with embedded Redis, or move to managed Redis like Upstash)
- [ ] Wire up live Stripe keys & live webhook (`payment_intent.succeeded`, `payment_intent.payment_failed`) + live Lulu credentials and order one real physical proof copy

## High-impact UX & trust (pre-launch)

- [ ] Add Terms of Service, Privacy Policy, Refund Policy, and a support email
- [ ] Make it clear during chat that you should upload 2–3 clear photos of each main character for best results
- [ ] Display remaining illustration regenerations (out of 15) in the UI
- [ ] Add order status & shipment tracking on `/dashboard` and `/projects/[id]`
- [ ] Verify client-side photo downsizing (`1.5 MB` / `2000px` JPEG) looks sharp enough across multi-photo phone uploads

## Post-launch polish

- [ ] Support ordering multiple copies / reorders (remove the duplicate paid-order block once ready)
- [ ] Replace the CSS-only `BookMockup` on the landing page with real sample illustrations
- [ ] Do first-pass edit of generated images to remove AI-ness
- [ ] Add analytics & error monitoring (e.g. PostHog + Sentry)
