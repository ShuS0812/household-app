# Household app

A private web app for two people, installed on each iPhone with **Add to Home Screen**. No App Store.

## What it does

- **Home**: bills that need funding now, your to-do score (today, week, month, year), what's left of this month's budget, investments, today's to-dos.
- **Bills**: found automatically from your statements. 3 days before a due date a bill turns red and
  stays red (even when overdue) until one of you taps **Account funded**, then **Paid**. Everything can be undone.
  Optional lock-screen reminders (see below) and an "Add to calendar" file with a 3-day alert.
- **Budget**: the month starts on your payday (default the 25th). Income, a limit per category,
  an investing goal, bills counted separately, "about RM x a day" left.
- **Insights**: six months of spending, this month against the same point last month, top places, who paid.
- **Invest**: EPF, ASB, stocks, mutual funds, PPF, gold and more, by owner, with a trend line.
  Money sent to Moomoo, Public Gold, PPF and SIPs is counted automatically.
- **To-dos**: *Today* shows spending, steps, screen time and other habits against their daily goals, the last 7 days, and longer-term goals. *To-dos* is one shared list; adding to it notifies the other person. *Shopping*: lists.
- **Hidden amounts**: every amount shows as dots until you tap **Show** (top of each money screen). Leaving the app hides them again.
- **Compare** (from Budget): this month to date vs the same day last month with budget vs actual; year to date in budget months; a month-by-month table of income, spending vs budget, bills, investing, left over, portfolio and categories.
- **Accounts**: Maybank, CIMB and ICICI balances. Every screen switches between **MYR and INR**
  (daily rate from the European Central Bank via frankfurter.dev, or your own rate). Amounts in the
  other currency show their original underneath.
- **Add**:
  - **Bank statement**: Maybank PDF, CIMB PDF or CSV, ICICI PDF or XLS. Read on the phone, never uploaded.
    Duplicates are skipped. Transfers between your own accounts are not counted as spending
    (put your names in Settings).
  - **Screenshot**: a receipt or a banking or e-wallet app screen. Read on the phone (tesseract), never uploaded.
    You review the items, change categories, or send one to Bills.
  - **Bank SMS**: paste messages, or forward them automatically with an iPhone Shortcut (shared version only).

  - **Apple Pay**: taps in shops arrive through an iPhone Shortcuts automation (shared version only, see below).

## Try it on this computer

```
npm install
npm run dev          # open the printed URL; data stays in this browser
npm test             # 17 tests: bills, budget, SMS, statement parsers, screenshot reading, currency
VITE_DEMO=1 npm run build   # build with made-up sample data
```

## Shared version for both phones (free)

Supabase (database and sign-in) plus Cloudflare Pages (hosting). Both have free tiers that cover two people.

1. **Supabase**: create a project in region *Southeast Asia (Singapore)*.
   SQL Editor > paste `supabase/schema.sql` > change the two emails and names at the bottom > Run.
2. Authentication > Users > *Add user* for each of you, with a password.
   Authentication > Sign In / Providers: turn **off** "Allow new users to sign up".
3. Project Settings > API: copy the URL and the *anon* key.
4. **Cloudflare Pages**: connect the GitHub repo. Build command `npm run build`, output `dist`.
   Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
   .
5. On each iPhone open the site in **Safari** > Share > **Add to Home Screen**. Open it from the
   home screen icon and sign in.

Only the two emails in `members` can read or write anything (row-level security). The anon key is
safe to ship in the app; the service-role key must never go in the app.

### Apple Watch and Health

`log_health` in `supabase/schema.sql` receives numbers from an iPhone Shortcut and fills in that person's linked habits
(steps, exercise minutes, or walking + running distance). To-dos > Habits > *Connect Apple Watch and Health* has the phone steps.
The day's total only goes up, and blank or zero readings (a locked phone) are ignored.

### Email screen (one person only)

Lists unread email that needs action, and marks promotions and ticked newsletters as read with one button (with Undo).

1. Supabase > SQL Editor: run `supabase/email.sql`. It switches the screen on for one login; the other can't open it.
2. In the Google Sheet's Apps Script add a second file with `google/email.gs`. Run `emailSetup` and copy the code from the log.
   Then Deploy > Manage deployments > edit > New version > Deploy (the link stays the same).
3. In the app: Home > Email > *Connect*, paste the code.

Email is read live from the script and never saved in the database. Emails needing action get the Gmail label "Household to-do" until Done.

### Bank SMS from iPhone automatically

1. Deploy the function: `supabase functions deploy sms --no-verify-jwt`.
2. In the app, Add > *Set up automatic capture* shows your endpoint and your personal token.
3. iPhone: Shortcuts > Automation > New > **Message**. *Message contains* `RM` (make another for `INR`),
   pick your banks as senders, **Run Immediately**. Action: *Get Contents of URL*, method POST,
   JSON body `token` = your token, `text` = Shortcut Input.

The function keeps only messages with an amount and drops anything that looks like an OTP.
The app files each message as a transaction when it opens.

### Apple Pay purchases from iPhone

1. Supabase > SQL Editor: paste `supabase/apple-pay.sql` and run it. No function to deploy.
2. On each iPhone, in the app: Add > Apple Pay > *Set up on this iPhone* lists the steps with copy buttons.

Only taps on a card reader run Apple's automation, not payments in apps or on websites. When the same purchase
later comes in on a statement (same amount, same bank, up to 5 days after the tap) the statement row replaces it.
Amounts not in RM or ₹ wait on the Add screen until someone enters them.

### To-do notifications

Needs iOS 16.4+ and the app added to the Home Screen. Adding a to-do or shopping item notifies the other person.

1. Run `supabase/daily.sql`.
2. Supabase > Edge Functions > Deploy a new function > Via Editor. Name it `notify`, paste `supabase/functions/notify/index.ts`, deploy.
3. On each phone: To-dos > To-dos > **Turn on**.

### Lock-screen bill reminders

Needs iOS 16.4+ and the app added to the Home Screen.

1. Set up to-do notifications (above) and turn them on on each phone.
2. `supabase functions deploy remind`.
3. Run the commented `cron.schedule` block at the end of `schema.sql` (09:00 Malaysia time daily).

## Files

- `src/main.js` screens and actions · `src/styles.css` look
- `src/logic.js` due dates and the 3-day rule · `src/budget.js` pay cycles and SMS parsing
- `src/import/` statement readers (`banks.js`), categories, transfers and bill detection (`categorize.js`)
- `src/ocr.js` screenshot reading · `src/money.js` MYR / INR
- `src/applepay.js` Apple Pay amounts and matching with statements
- `src/email.js` the Email screen · `google/email.gs` its Gmail side
- `src/store.js` on-device storage or Supabase · `src/demo.js` sample data for the preview
- `supabase/schema.sql` database · `supabase/functions/` SMS endpoint and daily reminders
