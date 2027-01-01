# Obshchak

Dues book for the Collectors and Boyars of the Bay City Brigade (GTA World roleplay, in-game money only).

The page itself runs on GitHub Pages. Logins and data live in a free Supabase project, because GitHub Pages cannot store data or check passwords. Open `index.html` before any setup and you get a demo with made-up members.

## Setup

**1. Create the database.** Make a free project at [supabase.com](https://supabase.com). Any name and region.

**2. Load the tables and access rules.** In the project, open **SQL Editor**, paste all of `supabase/setup.sql`, press **Run**. Once only.

**3. Turn off email confirmation.** **Authentication > Sign In / Providers > Email**, switch off **Confirm email**, save. Without this, new collectors are stuck waiting for an email.

**4. Connect the page.** Edit `js/config.js`:
- `supabaseUrl`: the project URL, like `https://abcdefgh.supabase.co`
- `supabaseKey`: the **publishable** key, from **Project Settings > API Keys**

The publishable key is meant to be public; the access rules in the database do the protecting. Never put the `secret` or `service_role` key in this file. That one bypasses every rule.

**5. Put it on GitHub.** Create a repository, upload the contents of this folder so that `index.html` is at the top level, then **Settings > Pages > Deploy from a branch > main > / (root)**. The address appears there after a minute or two. On a free GitHub plan the repository must be public.

**6. Create your own account first.** The first account becomes a Boyar automatically. Do this before you share the link. After that, add people yourself under **Users**: name, email, temporary password and access level. They pick their own password at first sign-in. Anyone who signs up on their own sees nothing until a Boyar gives them a level there.

**Updating from an earlier version?** Run `supabase/update.sql` once in the SQL Editor (it keeps your data), then upload the new files. Keep your own `js/config.js`.

## Who can do what

| | Collector | Boyar |
|---|---|---|
| See weeks, calendar, members, contact details | Yes | Yes |
| Submit payments, mark not paid, log contact | Yes | Yes |
| Log disciplinary actions | Yes | Yes |
| Void a payment or log entry | Own, within 24 hours | Any |
| Add and edit members | | Yes |
| Waive payments | | Yes |
| Reset the missed count (ends disciplinary status) | | Yes |
| Configuration: amounts, increases, disciplinary limit, names | | Yes |
| Add users, set access levels | | Yes |
| Mark an account as compromised, restore it | | Yes |

The database enforces this, not just the page.

## Photos, green lights and Shooters

- **Photo:** a Boyar opens a member and presses **Add photo**, then drags and zooms until the face fills the square. Use screenshots of characters, never photos of real people. Boyars and Collectors see it on the member's page.
- **Green light:** a Boyar presses **Green light** on a member and can add a payout in dollars and orders, which Shooters see. **Call off** ends it. Only Boyars and Shooters can see green lights; the database does not give them to Collectors who are not Shooters.
- **Shooter:** can be somebody's only access level, or an extra for a Collector or Boyar (tick **Also a Shooter** under Users), who then gets a Targets page next to everything else. Somebody who is only a Shooter sees one page, **Targets**: the nicknames of greenlit members, each opening to the photo, all personal details, notes and orders. On their own, Shooters get nothing about dues, other members or other users. A compromised Shooter sees nothing at all.

## Compromised accounts

When a Collector or Boyar is arrested, another Boyar opens **Users** and presses **Mark as compromised**. The database then refuses that account everything except a plain list of nicknames: no real names, numbers, addresses, dues, history, or entries of its own, no actions, and no password or email change. The screen does not say why.

- An app that is open and online clears itself within about 15 seconds (up to about a minute in a background tab). A device that is already offline keeps showing what was last on its screen.
- There must always be one Boyar who is not compromised, so have at least two. If the only Boyar is arrested, run this in the SQL Editor to promote someone: `update public.profiles set role = 'boyar' where display_name = 'Name';`
- Before restoring, set a new password with the snippet under **Forgotten password** below. The old one may be known.

## How dues are counted

- Weeks run Monday to Sunday, in UTC.
- Every new week costs the standard amount, $10,000. It never goes up because of earlier misses.
- A missed payment stays owed and grows: +50% when the next week starts, then +100% of that a week later, then it stays there. $10,000, $15,000, $30,000. Someone who misses two weeks owes $10,000 + $15,000 + $30,000 = $55,000 in the third.
- Only the unpaid part grows. The price is the one on the date paid, so a payment entered late is judged by its own date.
- "Everything owed" on the payment form pays the oldest week first. Pick a single week to do it differently.
- A week counts as missed only when a collector marks it. Unmarked past weeks stay owed at the standard amount and are listed on the "This week" page.
- 4 missed in a row is disciplinary action, until a Boyar resets the count or a waiver wipes it. Paying a week in full before its Sunday ends resets the count. Paying it later clears the debt, but the miss still counts.
- The **Discipline** page logs each action taken: what, when, by whom. If someone else typed it in, their name shows too. Logging an action does not end the disciplinary status; resetting the count does.
- Each member either pays dues or is **exempt** (street rats and low ranks). Exempt members are on the roster with full details but owe nothing. Changing it applies from the week you choose: a promotion never charges for earlier weeks, and a demotion leaves old debts owed but stops them growing. It also resets the missed count; disciplinary status stays until a Boyar resets it.
- A waiver covers every week its dates touch and cancels everything owed for those weeks, increases included. Other weeks stay owed, but do not grow while it lasts. It also wipes the count of missed weeks and the disciplinary status.
- All four numbers are in **Configuration**.
- Changing the amount never alters earlier weeks.

## Looking after it

- **Pausing:** Supabase pauses free projects after about a week with little activity. If the app can't reach the database, open the Supabase dashboard and press **Resume project**.
- **Backups:** the free plan has none. Export the tables from the Supabase Table Editor now and then.
- **Forgotten password:** run this in the SQL Editor, then tell them to change it from the menu under their name.

  ```sql
  update auth.users
  set encrypted_password = extensions.crypt('temporary-password', extensions.gen_salt('bf'))
  where email = 'their@email';
  ```
- **Tests:** `node --test tests/logic.test.js` checks the dues rules.

Fonts: PT Sans and PT Sans Narrow (SIL Open Font License). `vendor/supabase.js` is the official Supabase client (MIT).
