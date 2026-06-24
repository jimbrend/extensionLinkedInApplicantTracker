# Applicant Desk — Chrome extension (v1.1)

Capture LinkedIn applicants into a clean, navigable hiring dashboard with search,
status tracking, notes, and CSV/JSON export. Built for processing a large
applicant pile (e.g. 200 people) without clicking on each one.

## What's new in 1.1
- **Auto-capture while scrolling** — turn it on once; as rows render while you
  scroll the list, everyone is captured automatically. No per-row clicking.
- **Throttled email reveal** — clicks each "Contact info" trigger for you, one at
  a time with a randomized pause between each, then attaches the email to the
  right person. (Pacing matters — see the warning below.)
- **Strict de-duplication** — one person = one entry, keyed on profile URL. The
  same row seen many times while scrolling never duplicates, and a revealed email
  merges into the existing entry instead of creating a stray email-only row.

## Install (unpacked, ~1 minute)
1. Unzip `applicant-desk.zip` somewhere permanent (don't delete the folder after).
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the `applicant-desk` folder.
5. Pin the extension. (If you'd previously loaded an older version, click its
   **reload** icon on this page.)

## Use
On a LinkedIn applicants list or profile you'll see a small **Applicant Desk**
panel in the bottom-right corner of the page:

1. Tick **Auto-capture while scrolling**, then scroll through all 200 applicants
   at your own pace. The count climbs as you go.
2. Click **Reveal emails on page** to fill in emails for everyone currently
   loaded who doesn't have one yet. It works through them one at a time with a
   pause between each; you can hit **Stop revealing** anytime. Run it again after
   scrolling further to cover the next batch.
3. Click **Open dashboard →** to review, filter, tag, and export.

The same controls live in the extension popup.

## ⚠️ Read this about email reveal
Revealing an email means programmatically clicking "Contact info." Doing that
hundreds of times in quick succession is the classic pattern LinkedIn's
automation detection flags, and the account on the line is **yours**. This
extension paces the clicks (randomized ~1.6–2.8s apart) specifically to stay
under that radar, but no pacing is risk-free. Recommendations:
- Run reveal in modest batches rather than all 200 at once.
- Don't run other LinkedIn automation at the same time.
- If LinkedIn shows a CAPTCHA or warning, stop.

Also note: LinkedIn only exposes an email if the applicant shared one, so some
people will simply have no email to capture.

## If detection misses rows or the contact button
LinkedIn changes its markup often. Open the dashboard → **⚙ gear** → paste
updated CSS selectors (one per line) for the applicant card, the name, and the
contact/email trigger. Find current class names via right-click → Inspect on an
applicant row. Sending me a snippet of that HTML lets me ship accurate defaults.

## Privacy
All data stays local in your browser (`chrome.storage.local`). Nothing is sent
anywhere. Use only on applicants in your own hiring pipeline that you're
authorized to manage, and handle captured emails per applicable rules
(e.g. GDPR/CCPA).
