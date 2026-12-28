# Email: setup and operation

The website sends email through SMTP (Google Workspace / Gmail by default). Emails are first written
to the `MessageLog` table, then sent in the background, so a mail problem never breaks a lead,
ticket, order or payment.

## What is sent

| When | To | Template |
|---|---|---|
| New lead (hero query, contact form, mentorship) | admins; the lead if an email was given | `admin_new_lead`, `lead_confirmation` |
| New support ticket | admins; the student if an email was given | `admin_new_ticket`, `ticket_created` |
| Faculty replies to a ticket | the email on the ticket, else the student's account email | `ticket_reply` |
| Cash-on-delivery order placed / online order paid | admins; the customer | `admin_new_order`, `order_confirmation` |
| Course payment confirmed | admins; the student if the account has an email | `admin_new_enrollment`, `enrollment_receipt` |

Admin alerts follow the four switches in Admin > Settings > Notifications. Free enrolment
(`/api/enrollments`) sends nothing yet.

## One-time setup

1. In the Google account of the sending mailbox turn on **2-Step Verification**, then create an
   **App password** (Google Account > Security > App passwords). In a Workspace the admin may first
   have to allow app passwords.
2. Workspace admin console: make sure **SPF**, **DKIM** and **DMARC** are set for the domain, or the
   emails go to spam.
3. Put the settings in `.env.local` (your PC) and in the server's environment (never in git):

```
MAIL_ENABLED=1
SMTP_USER=info@himgyansagar.com
SMTP_PASS=<the 16-letter app password>
MAIL_FROM_NAME=GYANAM Academy
MAIL_ADMIN_TO=info@himgyansagar.com
SITE_URL=https://<your site address>
CRON_SECRET=<a long random text, at least 16 characters>
```

   Optional: `SMTP_HOST` (default smtp.gmail.com), `SMTP_PORT` (default 465), `MAIL_FROM_ADDRESS`,
   `MAIL_REPLY_TO`, `MAIL_ADMIN_HOURLY_CAP` (default 60).
4. Create the table (adds one new table, changes nothing else): `npx prisma db push`
5. Test the mailbox without the website: `npm run mail:test -- you@example.com`
   Check the inbox and the spam folder.

## Test mode

Set `MAIL_ALLOWLIST=you@example.com,other@example.com`. Mail then goes **only** to those addresses;
every other email is stored as SKIPPED. Remove the line to go live. With `MAIL_ENABLED` not `1`,
nothing is sent at all (all emails are SKIPPED).

## Retries on the Hostinger VPS

Emails that could not be sent are retried by `/api/cron/mail` (1, 5, 30, 120 minutes, 5 attempts).
Call it every minute from the server's crontab (`crontab -e`):

```
* * * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" http://127.0.0.1:3000/api/cron/mail > /dev/null
```

The same call deletes SENT and SKIPPED rows older than 90 days (they contain student details).

## The counsellors' morning email

Every morning one email lists the follow-ups due today or overdue, the leads of the last 24 hours, and the 5% codes that
lapse within 24 hours. A day with nothing to report sends nothing, and it is sent at most once a day to each address.

1. In `.env`: `MAIL_DIGEST_TO=gyanm.college@gmail.com` (comma-separated for more; without it the admin alert addresses are used).
2. Add a second line to the server's crontab (`crontab -e`), next to the mail retry line, using the same port and secret.
   9:00 am India is 03:30 UTC. Check the server's zone first with `timedatectl | grep "Time zone"`; if it already says
   Asia/Kolkata use `0 9` instead of `30 3`.

```
30 3 * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" http://127.0.0.1:3000/api/cron/leads-digest > /dev/null
```

3. To try it now: run the same curl without the `> /dev/null`. It answers with how many leads it found, and who it was
   queued for, or "nothing to report".

A 5% code taken in the chat is honoured for 48 hours (`ASSISTANT_OFFER_VALID_HOURS`).

## Follow-up emails to leads

A lead that agreed to email gets a short series: 24 hours, 48 hours, 5, 10, 15, 30 and 45 days, 3 months and 6 months after it
came in. It stops when the lead is converted or closed, has joined a course (an enrolled account with the same phone or email),
or presses Unsubscribe (every email has the link). Emails go out between 9 am and 8 pm India time, one step per lead at a time.

1. It is off until you set `LEAD_FOLLOWUPS_ENABLED=1` in `.env`.
2. To see who would get what without sending anything:
   `curl -s -H "Authorization: Bearer $SECRET" "http://127.0.0.1:3000/api/cron/lead-followups?dryRun=1"`
3. Add an hourly line to the crontab, next to the others:

```
0 * * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" http://127.0.0.1:3000/api/cron/lead-followups > /dev/null
```

The wording of each email is in `leadFollowUp()` in `lib/mail/templates.ts`. A run queues at most 100 emails.

## Looking at what happened

```sql
SELECT "createdAt","template","toAddress","status","attempts","lastError"
FROM "MessageLog" ORDER BY "createdAt" DESC LIMIT 50;
```

`FAILED` rows say why in `lastError`. Gmail's limit is about 500 emails a day (personal) or 2000
(Workspace); past it, emails wait and are retried.

## Safety rules built in

- Text typed by people is escaped in the HTML, and subjects cannot contain line breaks.
- A public form can send only one confirmation per email address per hour (nobody can use the
  forms to flood a stranger's inbox). Admin alerts stop at 60 per hour.
- The app password is never written to the log or the database.
- Changing the provider later (Resend, Brevo, SES) only means a new sender in `lib/mail/transport.ts`.
