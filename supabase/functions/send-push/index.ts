// Family Cup push notifications.
//
// One function, three jobs, chosen by the "job" field in the request body.
// pg_cron calls it on a schedule (see supabase/notifications.sql).
//
//   points  — every 5 min: announce any point submissions not yet announced,
//             batched into a single notification however many there are
//   events  — daily:       upcoming events that start tomorrow
//   sunday  — every half hour: reminds a family 30 minutes before their
//             own weekly call, in their own zone. Most families have none.
//   photo_submit — Mondays 5pm, in each person's own time zone
//   photo_vote   — Tuesdays 5pm, in each person's own time zone
//   weekly_question — Wednesdays 5pm, in each person's own time zone
//   photo_award  — Wednesdays: the family's prize to the most-hearted photo
//   requests     — every 10 min: announce new point requests, approve stale ones
//   side_quest   — monthly:   one odd thing to go and do, first to do it wins
//   ranks        — every 5 min:  announce anyone who climbed past someone
//                  on the leaderboard, whatever moved the points
//
// Everyone with a saved push token gets every notification. Copy is built
// per recipient, so the Sunday reminder can greet each person by name.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts';
import { householdOf, weeklyAsk } from '../_shared/weeklyAsk.ts';
import { callOf, nextCall } from '../_shared/familyCall.ts';
import { SIDE_QUESTS, QUEST_POINTS, questTitle } from '../_shared/sideQuests.ts';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const CHICAGO = 'America/Chicago';

// Falls back to a readable phrase when a submission has no custom_name.
const CATEGORY_PHRASE: Record<string, string> = {
  sunday_call:   'Sunday Call',
  weekly_photo:  'the photo contest',
  board_game:    'Game Night',
  recipe:        'Recipe Share',
  miscellaneous: 'services to the family',
};

type Recipient = {
  id: string;
  // Either channel may be missing: someone can have the app without
  // notifications granted, or an account with no address on file.
  token: string | null;
  email: string | null;
  username: string;
  firstName: string | null;
  familyId: string | null;
  // Shown as the band at the top of the email, so each family's mail is
  // headed with their own name rather than ours.
  familyName: string | null;
  timezone: string | null;
  notify: Record<string, boolean> | null;
};
type Message   = { title: string; body: string };

// Wall-clock parts in Chicago, whatever the server's own clock says.
function chicagoNow() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CHICAGO,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short',
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    date:    `${get('year')}-${get('month')}-${get('day')}`,
    hour:    Number(get('hour')),
    minute:  Number(get('minute')),
    weekday: get('weekday'),
  };
}

// Wall-clock weekday and hour in someone's own time zone, for the photo
// contest reminders. An unknown zone falls back to Chicago so the reminder
// still goes out rather than silently never firing.
function localParts(timezone: string | null) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || CHICAGO,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    hour: Number(get('hour')),
    weekday: get('weekday'),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

function addDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

// build() runs per recipient so copy can use their own name.
// Expo accepts at most 100 messages per request.
async function pushEach(all: Recipient[], build: (r: Recipient) => Message) {
  const recipients = all.filter((r) => r.token);
  if (recipients.length === 0) return { sent: 0 };
  let sent = 0;
  for (let i = 0; i < recipients.length; i += 100) {
    const batch = recipients.slice(i, i + 100).map((r) => ({
      to: r.token, sound: 'default', ...build(r),
    }));
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(batch),
    });
    if (!res.ok) throw new Error(`Expo push failed: ${res.status} ${await res.text()}`);
    sent += batch.length;
  }
  return { sent };
}

// Every subject is prefixed so the family can spot and filter these.
const SUBJECT_PREFIX = 'Family Cup: ';
// The app's own green, from the logo and the splash screen.
const GREEN      = '#3a6b4a';
const GREEN_DEEP = '#1B4332';

// Where a button sends you. These have to be https: mail clients strip
// an href whose scheme they do not recognise, so a clarkcup:// link
// arrives as styled text with nothing to click. The /open function is an
// https URL they keep, which then hands over to the app.
type EmailAction = { label: string; url: string };
const OPEN = (to: string) =>
  `https://tdprtdazqneazisdpqls.functions.supabase.co/open?to=${to}`;
const OPEN_REQUEST = { label: 'Approve or decline', url: OPEN('home') };
const OPEN_CONTEST = (label: string) => ({ label, url: OPEN('photo-contest') });

// Plain, readable, and the same words as the push. Inlined styles because
// mail clients strip stylesheets.
function emailHtml(m: Message, action?: EmailAction, familyName?: string | null) {
  const esc = (t: string) =>
    t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Only on the ones that actually want something from you. A button on a
  // notification with nothing to do is just another thing to ignore.
  const button = action
    ? `<a href="${action.url}" style="display:inline-block;margin-top:20px;background:${GREEN};color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:13px 24px;border-radius:999px">${esc(action.label)}</a>`
    : '';

  // Trailing whitespace is stripped from every line before this goes
  // out. A notification with no button leaves `${button}` as an empty
  // string on its own indented line -- four spaces and a newline -- and
  // quoted-printable has to encode a trailing space as "=20", which the
  // mail client then printed literally under the message.
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;background:#f4efe7;padding:32px 16px">
  <div style="max-width:480px;margin:0 auto;background:#fffdf9;border-radius:18px;border-top:5px solid ${GREEN_DEEP};padding:28px 26px">
    <div style="font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:${GREEN}">${esc(familyName || 'Family Cup')}</div>
    <h1 style="margin:10px 0 8px;font-size:22px;line-height:1.3;color:#1c1a16">${esc(m.title)}</h1>
    <p style="margin:0;font-size:16px;line-height:1.55;color:#4a4540">${esc(m.body)}</p>
    ${button}
  </div>
  <div style="max-width:480px;margin:14px auto 0;text-align:center;font-size:12px;color:#8a8278">
    You are getting this because you are in a Family Cup family.
    Turn these off under Notifications in your profile.
  </div>
</div>`.replace(/[ \t]+$/gm, '');
}

// Email alongside the push, same copy, sent through Gmail. A proper
// sending service wants a domain you own, which this family does not
// have; for five people Gmail's own SMTP is plenty and costs nothing.
//
// Silently does nothing until the two secrets are set, so notifications
// keep working regardless.
async function emailEach(
  all: Recipient[],
  build: (r: Recipient) => Message,
  action?: EmailAction,
) {
  const user = Deno.env.get('GMAIL_USER');
  const pass = Deno.env.get('GMAIL_APP_PASSWORD');
  if (!user || !pass) return { emailed: 0 };

  const recipients = all.filter((r) => r.email);
  if (recipients.length === 0) return { emailed: 0 };

  // One connection for the whole batch rather than one per person.
  const client = new SMTPClient({
    connection: {
      hostname: 'smtp.gmail.com',
      port: 465,
      tls: true,
      auth: { username: user, password: pass },
    },
  });

  let emailed = 0;
  try {
    for (const r of recipients) {
      const m = build(r);
      await client.send({
        from: `Family Cup <${user}>`,
        to: r.email as string,
        subject: SUBJECT_PREFIX + m.title,
        html: emailHtml(m, action, r.familyName),
      });
      emailed += 1;
    }
  } catch (e) {
    // A mail failure must never take the push notification down with it.
    console.error('SMTP failed:', (e as Error).message);
  } finally {
    try { await client.close(); } catch { /* nothing to close */ }
  }
  return { emailed };
}

// Both channels, one copy. Everything except the Sunday call uses this;
// the Sunday reminder stays push-only on purpose.
async function notifyEach(
  recipients: Recipient[],
  build: (r: Recipient) => Message,
  action?: EmailAction,
) {
  const [push, mail] = await Promise.all([
    pushEach(recipients, build),
    emailEach(recipients, build, action),
  ]);
  return { ...push, ...mail };
}

// Record what we told a family, in the words we told them, so the
// Activity Center can show the scheduled reminders alongside everything
// else. One row per family rather than per person: the feed is shared,
// so the copy here drops the personal greeting.
//
// Idempotent on (family, kind, key). The photo reminders walk round the
// world an hour at a time, and this keeps that as a single entry.
async function logActivity(
  supabase: any,
  familyIds: (string | null | undefined)[],
  kind: string,
  dedupeKey: string,
  title: string,
  body: string,
) {
  const families = [...new Set(familyIds.filter(Boolean))] as string[];
  if (families.length === 0) return;
  const { error } = await supabase
    .from('activity_events')
    .upsert(
      families.map((family_id) => ({ family_id, kind, dedupe_key: dedupeKey, title, body })),
      { onConflict: 'family_id,kind,dedupe_key', ignoreDuplicates: true },
    );
  // Never fail a send over the log: the notification already went out.
  if (error) console.error('activity log failed:', error.message);
}

Deno.serve(async (req) => {
  // Only our own cron jobs may trigger this.
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // force skips the clock gate on the photo reminders, for sending one on
  // purpose rather than waiting for 5pm to come round. Still behind the
  // cron secret, so only we can ask for it.
  const { job, force, to } = await req.json()
    .catch(() => ({ job: null, force: false, to: null }));
  const now = chicagoNow();

  // Proves the mail path end to end without troubling the family: one
  // address, named in the request, and nothing else happens.
  if (job === 'email_test') {
    if (!to) return Response.json({ error: 'email_test needs a "to" address' }, { status: 400 });
    const only: Recipient = {
      id: 'test', token: null, email: to as string,
      username: 'Hufflepuff', firstName: null,
      familyId: null, familyName: null, timezone: null, notify: null,
    };
    const r = await emailEach(
      [only],
      () => ({
        title: '🦉 Owl post',
        body: 'If this landed in your inbox, the Family Cup emails are working. The button below should open the app.',
      }),
      OPEN_CONTEST('Open the photo contest'),
    );
    return Response.json({ job, to, ...r });
  }

  // Everyone who has opened the app and granted permission.
  // Anyone reachable by either channel. This used to be push tokens only;
  // email reaches people who never granted notifications, so the filter
  // moved down into the senders themselves.
  const { data: people, error: peopleErr } = await supabase
    .from('profiles')
    .select('id, username, first_name, email, push_token, timezone, notify, family_id')
    .or('push_token.not.is.null,email.not.is.null');
  if (peopleErr) return Response.json({ error: peopleErr.message }, { status: 500 });

  // One lookup for every family's name: the emails are headed with it.
  const { data: famRows } = await supabase.from('families').select('id, name');
  const familyNames = new Map<string, string>(
    (famRows ?? []).map((f: any) => [f.id as string, f.name as string]),
  );

  const everyone: Recipient[] = (people ?? []).map((p) => ({
    id: (p as any).id as string,
    token: (p as any).push_token ?? null,
    email: (p as any).email ?? null,
    username: p.username as string,
    firstName: (p as any).first_name ?? null,
    familyId: (p as any).family_id ?? null,
    familyName: familyNames.get((p as any).family_id) ?? null,
    timezone: (p as any).timezone ?? null,
    notify: (p as any).notify ?? null,
  }));

  // Opt-out, not opt-in: a missing preference means they want it.
  const wants = (key: string) => everyone.filter((r) => r.notify?.[key] !== false);
  // Everyone who wants the call reminder, of any family. The sunday job
  // narrows this to the families that actually hold a call.
  const recipients = wants('sunday');

  if (job === 'points') {
    // Everything logged since the last run, so a flurry of entries becomes one buzz.
    const { data: fresh, error } = await supabase
      .from('point_submissions')
      .select('id, points, category, custom_name, family_id, profiles!user_id(username)')
      .is('notified_at', null);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!fresh || fresh.length === 0) return Response.json({ skipped: 'nothing new' });

    const describe = (s: any) =>
      s.custom_name?.trim() || CATEGORY_PHRASE[s.category] || 'being awesome';

    // Everyone who got the same points for the same thing is named once,
    // so a family call reads "Kari, Kelly and Kris each got 50 points for
    // the Sunday call" instead of the same sentence three times over.
    const group = (list: any[]) => {
      const byReason = new Map<string, { points: number; what: string; names: string[] }>();
      for (const s of list) {
        const what = describe(s);
        const key = `${s.points}|${what}`;
        const g = byReason.get(key) ?? { points: s.points, what, names: [] as string[] };
        const who = s.profiles?.username ?? 'Someone';
        if (!g.names.includes(who)) g.names.push(who);
        byReason.set(key, g);
      }
      // The family named themselves after the houses, so the house-points
      // cadence lands: "Fifty points to Hufflepuff, for Sunday Call."
      return [...byReason.values()].map((g) =>
        g.names.length === 1
          ? `${g.points} points to ${g.names[0]}, for ${g.what}`
          : `${g.points} points each to ${joinNames(g.names)}, for ${g.what}`,
      );
    };

    // Each family hears only about itself. The service role bypasses RLS, so
    // without this everyone would be told every family's news.
    const byFamily = new Map<string, any[]>();
    for (const row of fresh as any[]) {
      if (!row.family_id) continue;
      byFamily.set(row.family_id, [...(byFamily.get(row.family_id) ?? []), row]);
    }

    let sent = 0;
    for (const [familyId, rows] of byFamily) {
      const audience = wants('points').filter((r) => r.familyId === familyId);
      if (audience.length === 0) continue;

      const lines = group(rows);
      const shown = lines.slice(0, 3).join(' · ');
      const rest  = lines.length - 3;
      const body  = rest > 0
        ? `${shown} · and ${rest} more`
        : lines.length === 1 ? `${shown}!` : shown;
      const r = await notifyEach(audience, () => ({ title: '🏆 Points have been awarded', body }));
      sent += r.sent;
    }

    // Mark them announced only after the send succeeded, so a failure retries.
    await supabase
      .from('point_submissions')
      .update({ notified_at: new Date().toISOString() })
      .in('id', (fresh as any[]).map((s) => s.id));

    return Response.json({ job, entries: fresh.length, families: byFamily.size, sent });
  }

  // ── Standings ───────────────────────────────────────────────────
  // Every few minutes, compare the leaderboard to the last time we
  // looked. Anyone who climbed past someone gets announced. Runs on its
  // own rather than inside the points job so it also catches the moves
  // caused by a photo award, an approved request, or points added by
  // hand in the database.
  if (job === 'ranks') {
    const { data: people, error } = await supabase
      .from('profiles')
      .select('id, username, total_points, family_id')
      .not('family_id', 'is', null);
    if (error) return Response.json({ error: error.message }, { status: 500 });

    // A family that has hidden its standings must not be told who just
    // took the lead -- that push would undo the whole point of hiding
    // the chart. Their snapshot still updates below, so when the hiding
    // lifts nobody gets a burst about moves they missed.
    const today = new Date().toISOString().slice(0, 10);
    const { data: hidden } = await supabase
      .from('families')
      .select('id, hide_rankings_until')
      .gte('hide_rankings_until', today);
    const quiet = new Set((hidden ?? []).map((f: any) => f.id));

    const { data: snaps } = await supabase
      .from('rank_snapshots')
      .select('family_id, standings');
    const previous = new Map<string, Record<string, number>>();
    for (const s of (snaps ?? []) as any[]) previous.set(s.family_id, s.standings ?? {});

    // Standard competition ranking: equal points share a place, so two
    // people tied for 2nd are both 2nd and the next is 4th.
    const rankOf = (members: any[]) => {
      const sorted = [...members].sort((a, b) => b.total_points - a.total_points);
      const ranks: Record<string, number> = {};
      sorted.forEach((m, i) => {
        const tied = sorted.findIndex((x) => x.total_points === m.total_points);
        ranks[m.id] = tied + 1;
      });
      return ranks;
    };

    const ordinal = (n: number) => {
      const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th'
        : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
      return `${n}${suffix}`;
    };

    const byFamily = new Map<string, any[]>();
    for (const p of (people ?? []) as any[]) {
      byFamily.set(p.family_id, [...(byFamily.get(p.family_id) ?? []), p]);
    }

    let sent = 0;
    const snapshots: any[] = [];
    for (const [familyId, members] of byFamily) {
      const now = rankOf(members);
      snapshots.push({ family_id: familyId, standings: now, updated_at: new Date().toISOString() });

      // Standings hidden: the snapshot above still moves on, so when the
      // hiding lifts nobody gets a burst about passes they never saw.
      if (quiet.has(familyId)) continue;

      const before = previous.get(familyId);
      // First time we have seen this family: record where they stand and
      // say nothing, rather than announcing a move nobody made.
      if (!before || Object.keys(before).length === 0) continue;
      if (members.length < 2) continue;

      const name = (id: string) => members.find((m) => m.id === id)?.username ?? 'Someone';
      const points = (id: string) => members.find((m) => m.id === id)?.total_points ?? 0;

      // Someone moved up if their place number got smaller. Whoever they
      // passed was ahead of them before and is behind them now -- a tie
      // counts as neither, so drawing level is not announced as a pass.
      const lines: { lead: boolean; text: string }[] = [];
      for (const m of members) {
        const was = before[m.id];
        if (was === undefined || now[m.id] >= was) continue;
        const passed = members
          .filter((x) => before[x.id] !== undefined
            && before[x.id] < was
            && now[x.id] > now[m.id])
          .sort((a, b) => now[a.id] - now[b.id]);
        if (passed.length === 0) continue;

        const place = now[m.id];
        const gap = points(m.id) - points(passed[0].id);
        lines.push(place === 1
          ? {
              lead: true,
              text: `${m.username} has taken the Cup from ${joinNames(passed.map((x) => x.username))}, ahead by ${gap} ${gap === 1 ? 'point' : 'points'}.`,
            }
          : {
              lead: false,
              text: `${m.username} climbs past ${joinNames(passed.map((x) => x.username))} into ${ordinal(place)}, by ${gap} ${gap === 1 ? 'point' : 'points'}.`,
            });
      }
      if (lines.length === 0) continue;

      const audience = wants('ranks').filter((r) => r.familyId === familyId);
      if (audience.length === 0) continue;

      const message: Message = {
        title: lines.some((l) => l.lead) ? '👑 The Cup changes hands' : '⏳ The hourglasses have shifted',
        body: lines.map((l) => l.text).join(' '),
      };
      const r = await notifyEach(
        audience,
        () => message,
        { label: 'See the standings', url: OPEN('cup') },
      );
      sent += r.sent;

      // Keyed on the resulting order, so a retry after a failed send
      // cannot log the same shuffle twice.
      const key = members
        .map((m) => `${m.id}:${now[m.id]}`)
        .sort()
        .join(',');
      await logActivity(supabase, [familyId], 'rank_change', key, message.title, message.body);
    }

    // Written last: if the send threw, the old snapshot survives and the
    // next run tries again rather than swallowing the move.
    if (snapshots.length > 0) {
      const { error: snapErr } = await supabase
        .from('rank_snapshots')
        .upsert(snapshots, { onConflict: 'family_id' });
      if (snapErr) console.error('snapshot save failed:', snapErr.message);
    }

    return Response.json({ job, families: byFamily.size, sent });
  }

  if (job === 'events') {
    const tomorrow = addDays(now.date, 1);
    const { data: events, error } = await supabase
      .from('upcoming_events')
      .select('name, icon, family_id, profiles!profile_id(username)')
      .eq('event_date', tomorrow);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!events || events.length === 0) return Response.json({ skipped: 'nothing tomorrow' });

    const byFamily = new Map<string, any[]>();
    for (const e of events as any[]) {
      if (!e.family_id) continue;
      byFamily.set(e.family_id, [...(byFamily.get(e.family_id) ?? []), e]);
    }

    let sent = 0;
    for (const [familyId, list] of byFamily) {
      const audience = wants('events').filter((r) => r.familyId === familyId);
      if (audience.length === 0) continue;

      let message: Message;
      if (list.length === 1) {
        const who = list[0].profiles?.username;
        message = who
          ? { title: `🧳 Pack your trunk, ${who}!`, body: `${list[0].name} is tomorrow. Go on, then.` }
          : { title: '🧳 Pack your trunks!', body: `${list[0].name} is tomorrow. Go on, then.` };
      } else {
        message = {
          title: '🧳 Pack your trunks!',
          body: `Tomorrow brings ${joinNames(list.map((e) => e.name))}. Busy week for this family.`,
        };
      }
      const r = await notifyEach(audience, () => message);
      await logActivity(supabase, [familyId], 'event_reminder', tomorrow, message.title, message.body);
      sent += r.sent;
    }

    return Response.json({ job, events: events.length, families: byFamily.size, sent });
  }

  if (job === 'sunday') {
    // Whoever holds a weekly call, whenever they hold it. The Clarks are
    // Sundays at 10am Chicago, which this used to hardcode; every other
    // family has call_day null and is skipped.
    const { data: calling, error: callErr } = await supabase
      .from('families')
      .select('id, call_day, call_time, call_tz')
      .not('call_day', 'is', null);
    if (callErr) return Response.json({ error: callErr.message }, { status: 500 });

    // Cron wakes this every half hour, so fire for a call that is between
    // 15 and 45 minutes away: a half-hour window hit exactly once whatever
    // time of day the call is set to.
    const LEAD_MIN = 30, HALF = 15;
    const due = (calling ?? []).flatMap((f: any) => {
      const call = callOf(f);
      if (!call) return [];
      const mins = (nextCall(call).getTime() - Date.now()) / 60_000;
      return mins >= LEAD_MIN - HALF && mins < LEAD_MIN + HALF
        ? [{ familyId: f.id as string, call }]
        : [];
    });
    if (due.length === 0) {
      return Response.json({ skipped: 'no family call is half an hour away' });
    }

    // One reminder per call. The window should only come round once, but
    // a retried invocation must not buzz everyone twice.
    const sent: Record<string, number> = {};
    for (const { familyId, call } of due) {
      const localDay = new Intl.DateTimeFormat('en-CA', {
        timeZone: call.tz, year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date());

      const { data: already } = await supabase
        .from('activity_events')
        .select('id')
        .eq('family_id', familyId).eq('kind', 'sunday').eq('dedupe_key', localDay)
        .maybeSingle();
      if (already) continue;

      const theirs = recipients.filter((r) => r.familyId === familyId);
      if (theirs.length === 0) continue;

      const result = await pushEach(theirs, (r) => ({
        title: `🔮 Gather round, ${r.username}!`,
        body:  'The family call starts in 30 minutes. No Floo powder required.',
      }));
      await logActivity(
        supabase, [familyId], 'sunday', localDay,
        '🔮 Gather round!', 'The family call starts in 30 minutes. No Floo powder required.',
      );
      sent[familyId] = (result as any).sent ?? theirs.length;
    }

    return Response.json({ job, families: Object.keys(sent).length, sent });
  }

  // Point requests: tell the family about new ones, and approve anything
  // nobody answered within 48 hours.
  if (job === 'requests') {
    const { data: fresh } = await supabase
      .from('point_requests')
      .select('id, family_id, points, options, custom_name, requester_id, beneficiary_id, profiles!requester_id(username), beneficiary:profiles!beneficiary_id(username)')
      .eq('status', 'pending')
      .is('notified_at', null);

    let announced = 0;
    for (const r of (fresh ?? []) as any[]) {
      const audience = wants('points').filter((x) => x.familyId === r.family_id);
      if (audience.length > 0) {
        const who  = r.profiles?.username ?? 'Someone';
        const whom = r.beneficiary?.username ?? who;
        const self = r.requester_id === r.beneficiary_id;
        const opts: number[] = r.options ?? [];

        // Four shapes: asking for yourself or nominating someone else,
        // each either a flat amount or a poll between amounts.
        const body = opts.length > 0
          ? (self
              ? `${whom} puts it to the family: ${joinNames(opts.map(String))} points for ${r.custom_name}? Pick a number — silence hands them the first one after 48 hours.`
              : `${who} nominates ${whom} for ${r.custom_name}. How much is it worth — ${joinNames(opts.map(String))} points? Pick a number, or decline.`)
          : (self
              ? `${whom} petitions the family for ${r.points} points, for ${r.custom_name}. Grant it or deny it — silence counts as a yes after 48 hours.`
              : `${who} petitions the family to award ${whom} ${r.points} points, for ${r.custom_name}. Grant it or deny it — silence counts as a yes after 48 hours.`);

        await notifyEach(audience, () => ({
          title: opts.length > 0 ? '🗳️ Owl post — the family decides' : '🦉 Owl post',
          body,
        }), OPEN_REQUEST);
        announced += audience.length;
      }
      await supabase.from('point_requests')
        .update({ notified_at: new Date().toISOString() }).eq('id', r.id);
    }

    // Settle anything that has been open 48 hours. No votes counts as a
    // yes; a tie goes to the receiver; more rejections than approvals is
    // the only way a request is declined.
    const cutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    const { data: stale } = await supabase
      .from('point_requests')
      .select('id, family_id, requester_id, beneficiary_id, points, options, custom_name, notes, photo_url')
      .eq('status', 'pending')
      .lt('created_at', cutoff);

    let approved = 0, declined = 0;
    for (const r of (stale ?? []) as any[]) {
      const { data: cast } = await supabase
        .from('point_request_votes').select('approve, choice').eq('request_id', r.id);
      const votes = (cast ?? []) as any[];
      const no    = votes.filter((v) => !v.approve).length;
      const opts: number[] = r.options ?? [];

      // How many points this ends up being worth, and whether the family
      // said no. A poll counts each amount separately; declining beats
      // an amount only if more people declined than picked that amount.
      let award = r.points;
      let rejected: boolean;

      if (opts.length > 0) {
        const tally = new Map<number, number>();
        for (const o of opts) tally.set(o, 0);
        for (const v of votes) {
          if (!v.approve || v.choice == null) continue;
          if (tally.has(v.choice)) tally.set(v.choice, (tally.get(v.choice) ?? 0) + 1);
        }
        const best = Math.max(...tally.values());
        // Nobody picked anything: the asker's own first suggestion stands.
        if (best === 0) {
          rejected = no > 0;
          award = opts[0];
        } else {
          rejected = no > best;
          // Tied amounts go to the larger, the same way a tied yes/no
          // goes to the person receiving.
          award = Math.max(...opts.filter((o) => tally.get(o) === best));
        }
      } else {
        const yes = votes.filter((v) => v.approve).length;
        rejected = no > yes;
      }

      if (rejected) {
        await supabase.from('point_requests')
          .update({ status: 'declined', resolved_at: new Date().toISOString() })
          .eq('id', r.id);
        declined += 1;
        continue;
      }

      const { error } = await supabase.from('point_submissions').insert({
        user_id: r.beneficiary_id ?? r.requester_id,
        family_id: r.family_id,
        category: 'miscellaneous',
        custom_name: r.custom_name,
        points: award,
        notes: r.notes,
        photo_url: r.photo_url,
      });
      if (error) continue;
      // points is the settled amount from here on, so the feed and the
      // Activity Center show what was actually awarded rather than the
      // asking price.
      await supabase.from('point_requests')
        .update({ status: 'approved', points: award, resolved_at: new Date().toISOString() })
        .eq('id', r.id);
      approved += 1;
    }

    if (announced === 0 && approved === 0 && declined === 0)
      return Response.json({ skipped: 'no requests to handle' });
    return Response.json({ job, announced, approved, declined });
  }

  // Settle the photo contest: the family's own contest_points to whoever
  // had the most hearts for the week whose voting closed yesterday. Ties
  // all win. Runs Wednesdays; photo_awards stops a week paying out twice.
  if (job === 'photo_award') {
    const week = addDays(now.date, -2); // Wednesday back to Monday
    const [{ data: entries }, { data: votes }, { data: done }] = await Promise.all([
      supabase.from('photo_entries')
        .select('id, family_id, profile_id, profiles!profile_id(username)').eq('week_start', week),
      supabase.from('photo_votes').select('entry_id').eq('week_start', week),
      supabase.from('photo_awards').select('family_id').eq('week_start', week),
    ]);
    // What each family pays for winning. Was a literal 100 here.
    const { data: prizes } = await supabase.from('families').select('id, contest_points');
    const prizeOf = new Map<string, number>(
      (prizes ?? []).map((f: any) => [f.id as string, Number(f.contest_points) || 100]),
    );
    if (!entries || entries.length === 0) return Response.json({ skipped: `no entries for ${week}` });

    const settled = new Set((done ?? []).map((d: any) => d.family_id));
    const hearts  = new Map<string, number>();
    for (const v of votes ?? []) {
      hearts.set((v as any).entry_id, (hearts.get((v as any).entry_id) ?? 0) + 1);
    }

    const byFamily = new Map<string, any[]>();
    for (const e of entries as any[]) {
      if (settled.has(e.family_id)) continue;
      byFamily.set(e.family_id, [...(byFamily.get(e.family_id) ?? []), e]);
    }

    const rows: any[] = [];
    const marks: any[] = [];
    const announce: { familyId: string; names: string[]; hearts: number; points: number }[] = [];
    for (const [familyId, familyEntries] of byFamily) {
      const top = Math.max(...familyEntries.map((e) => hearts.get(e.id) ?? 0));
      if (top === 0) continue; // nobody voted; nothing to award
      const winners = familyEntries.filter((e) => (hearts.get(e.id) ?? 0) === top);
      for (const e of winners) {
        rows.push({
          user_id: e.profile_id,
          family_id: familyId,
          category: 'weekly_photo',
          custom_name: 'Photo contest winner',
          points: prizeOf.get(familyId) ?? 100,
          // Announced by name below, so keep it out of the points digest
          // rather than telling everyone twice.
          notified_at: new Date().toISOString(),
        });
      }
      marks.push({ family_id: familyId, week_start: week });
      announce.push({
        familyId,
        names: winners.map((e: any) => e.profiles?.username).filter(Boolean),
        hearts: top,
        points: prizeOf.get(familyId) ?? 100,
      });
    }
    if (rows.length === 0) return Response.json({ skipped: `nothing to settle for ${week}` });

    // Mark first: awarding twice is worse than not awarding, and the
    // points job will announce these on its next run either way.
    const { error: markErr } = await supabase.from('photo_awards').insert(marks);
    if (markErr) return Response.json({ error: markErr.message }, { status: 500 });
    const { error: ptsErr } = await supabase.from('point_submissions').insert(rows);
    if (ptsErr) return Response.json({ error: ptsErr.message }, { status: 500 });

    // Tell each family who won.
    let told = 0;
    for (const a of announce) {
      const audience = wants('photo').filter((r) => r.familyId === a.familyId);
      if (audience.length === 0 || a.names.length === 0) continue;
      const who = joinNames(a.names);
      const body = a.names.length > 1
        ? `${who} cannot be separated — ${a.hearts} ${a.hearts === 1 ? 'heart' : 'hearts'} each, and ${a.points} points apiece.`
        : `${who} takes the week with ${a.hearts} ${a.hearts === 1 ? 'heart' : 'hearts'}. ${a.points} points, richly deserved.`;
      const r = await notifyEach(
        audience,
        () => ({ title: '🏆 And the winner is...', body }),
        OPEN_CONTEST('See the photo'),
      );
      await logActivity(supabase, [a.familyId], 'photo_award', week, '🏆 And the winner is...', body);
      told += r.sent;
    }

    return Response.json({ job, week, winners: rows.length, families: marks.length, told });
  }

  // Photo contest deadlines, at 5pm wherever each person is. Cron wakes this
  // every hour; each run notifies only the people for whom it is now 5pm on
  // the right day.
  if (job === 'photo_submit' || job === 'photo_vote') {
    const wantDay = job === 'photo_submit' ? 'Mon' : 'Tue';

    // Whose 5pm is it right now, and which contest week is that for them?
    // A week is named for the Monday photos are due, so Monday's reminder
    // is about today and Tuesday's vote reminder is about yesterday.
    const atFive = wants('photo')
      .map((r) => ({ r, local: localParts(r.timezone) }))
      .filter((x) => force || (x.local.weekday === wantDay && x.local.hour === 17))
      .map((x) => ({
        r: x.r,
        // Forced out of hours, the local date may not be the contest day,
        // so fall back to Chicago's idea of the week rather than naming a
        // week that does not exist.
        week: force
          ? (job === 'photo_submit' ? now.date : addDays(now.date, -1))
          : (job === 'photo_submit' ? x.local.date : addDays(x.local.date, -1)),
      }));
    if (atFive.length === 0) return Response.json({ skipped: 'nobody at 5pm right now' });

    const weeks = [...new Set(atFive.map((x) => x.week))];

    // Nobody gets nagged about something they have already done.
    const [{ data: entries }, { data: cast }] = await Promise.all([
      supabase.from('photo_entries').select('profile_id, week_start').in('week_start', weeks),
      supabase.from('photo_votes').select('voter_id, week_start').in('week_start', weeks),
    ]);
    const done = new Set(
      job === 'photo_submit'
        ? (entries ?? []).map((e: any) => `${e.profile_id}|${e.week_start}`)
        : (cast ?? []).map((v: any) => `${v.voter_id}|${v.week_start}`),
    );

    const stillToGo = atFive.filter((x) => !done.has(`${x.r.id}|${x.week}`));
    const due = stillToGo.map((x) => x.r);
    if (due.length === 0) return Response.json({ skipped: 'everyone at 5pm has already done it' });

    const message: Message = job === 'photo_submit'
      ? { title: '📸 The Daily Prophet needs a cover',
          body:  'Entries close tonight. Send your best one before the owls fly.' }
      : { title: '🗳️ Cast your vote',
          body:  'Voting closes tonight. Pick the photo worthy of the front page.' };

    const result = await notifyEach(
      due,
      () => message,
      OPEN_CONTEST(job === 'photo_submit' ? 'Submit your photo' : 'Vote now'),
    );

    // Keyed on the contest week, not the day: this job runs every hour and
    // reaches each time zone as its own 5pm arrives, so a single reminder
    // would otherwise land in the feed once per zone.
    const weekOf = new Map<string, string>();
    for (const x of stillToGo) {
      if (x.r.familyId && !weekOf.has(x.r.familyId)) weekOf.set(x.r.familyId, x.week);
    }
    for (const [familyId, week] of weekOf) {
      await logActivity(supabase, [familyId], job, week, message.title, message.body);
    }
    return Response.json({ job, reminded: due.length, alreadyDone: atFive.length - due.length, ...result });
  }

  // The Knowledge tab's question of the week, at 5pm on Wednesday
  // wherever each person is. Cron wakes this hourly, like the photo
  // reminders above.
  if (job === 'weekly_question') {
    const due = wants('question')
      .filter((r) => r.familyId)
      .map((r) => ({ r, local: localParts(r.timezone) }))
      .filter((x) => force || (x.local.weekday === 'Wed' && x.local.hour === 17));
    if (due.length === 0) return Response.json({ skipped: 'nobody at 5pm Wednesday right now' });

    // Who each family has anything on record about, worked out the way
    // the Knowledge tab does it, so both land on the same question.
    const askable = new Map<string, string[]>();
    for (const familyId of new Set(due.map((x) => x.r.familyId as string))) {
      const [{ data: known, error }, { data: fam }, { data: members }] = await Promise.all([
        supabase.from('memories').select('people')
          .eq('kind', 'knowledge').eq('family_id', familyId),
        supabase.from('families').select('household').eq('id', familyId).maybeSingle(),
        supabase.from('profiles').select('username, first_name')
          .eq('family_id', familyId).order('created_at'),
      ]);
      if (error) return Response.json({ error: error.message }, { status: 500 });
      const names = new Set((known ?? []).flatMap((m: any) => m.people ?? []));
      // The family's own list where they have one, their members otherwise.
      const household = householdOf(
        (fam as any)?.household,
        ((members ?? []) as any[]).map((m) => (m.first_name ?? '').trim() || m.username),
      );
      askable.set(familyId, household.filter((n) => names.has(n)));
    }

    const questions = new Map<string, string>();
    for (const { r, local } of due) {
      const [y, m, d] = local.date.split('-').map(Number);
      questions.set(r.id, weeklyAsk(
        askable.get(r.familyId as string) ?? [],
        new Date(y, m - 1, d),
        r.firstName?.trim() || r.username,
      ).question);
    }

    const result = await notifyEach(
      due.map((x) => x.r),
      (r) => ({
        title: `💭 A question for you, ${r.username}`,
        body: `${questions.get(r.id)} Tell us in the Knowledge tab.`,
      }),
      { label: 'Answer it', url: OPEN('knowledge') },
    );

    // Everyone may have a different question, so the shared feed only
    // says they are out. The local date is the same Wednesday in every
    // zone, which keeps this to one entry.
    for (const { r, local } of due) {
      await logActivity(
        supabase, [r.familyId], job, local.date,
        '💭 This week’s question is out', 'Open the Knowledge tab to answer yours.',
      );
    }
    return Response.json({ job, asked: due.length, ...result });
  }

  // ── Side Quests ───────────────────────────────────────────────────
  // Once a month each family is handed one odd thing to go and do, and
  // the first one to do it takes the points. Runs on the 1st.
  //
  // A quest nobody managed is stood down first, so there is always room
  // for the new one; the unique index allows a family only one open
  // quest at a time, which is also what keeps this job from drawing
  // twice if it is ever run twice in a day.
  if (job === 'side_quest') {
    // Anything still open from last month had its chance.
    await supabase.from('side_quests')
      .update({ expired_at: new Date().toISOString() })
      .is('winner_id', null).is('expired_at', null)
      .lt('started_at', new Date(Date.now() - 20 * 86400 * 1000).toISOString());

    // Families with somebody in them to ask.
    const families = [...new Set(everyone.map((r) => r.familyId).filter(Boolean))] as string[];

    // What each family has been set lately, so a quest does not come
    // round again while they still remember it.
    const { data: past } = await supabase
      .from('side_quests').select('family_id, quest_key, started_at')
      .order('started_at', { ascending: false });

    // A family that still has one open is left alone.
    const { data: openNow } = await supabase
      .from('side_quests').select('family_id')
      .is('winner_id', null).is('expired_at', null);
    const busy = new Set((openNow ?? []).map((q: any) => q.family_id));

    const drawn: string[] = [];
    for (const familyId of families) {
      if (busy.has(familyId)) continue;

      const recent = (past ?? [])
        .filter((q: any) => q.family_id === familyId)
        .slice(0, 6).map((q: any) => q.quest_key);

      // Vote quests need the voting half, which does not exist yet.
      const eligible = SIDE_QUESTS.filter(
        (q) => (q.mode ?? 'first') === 'first' && !recent.includes(q.key),
      );
      // Everything has come round recently: allow repeats rather than
      // skip a family's month.
      const pool = eligible.length > 0
        ? eligible
        : SIDE_QUESTS.filter((q) => (q.mode ?? 'first') === 'first');
      if (pool.length === 0) continue;

      const quest  = pool[Math.floor(Math.random() * pool.length)];
      const detail = quest.pick?.length
        ? quest.pick[Math.floor(Math.random() * quest.pick.length)]
        : null;
      const title  = questTitle(quest.title, detail);

      const { data: row, error } = await supabase.from('side_quests').insert({
        family_id: familyId,
        quest_key: quest.key,
        detail,
        title,
        blurb: quest.blurb,
        emoji: quest.emoji,
        points: QUEST_POINTS,
      }).select('id').maybeSingle();
      // A unique-index collision means somebody else got there first.
      if (error || !row) continue;

      const audience = wants('side_quest').filter((r) => r.familyId === familyId);
      await notifyEach(
        audience,
        () => ({
          title: `${quest.emoji} Side Quest: ${title}`,
          body: `${quest.blurb} First one to do it takes ${QUEST_POINTS} points.`,
        }),
        { label: 'See the quest', url: OPEN('home') },
      );
      await logActivity(
        supabase, [familyId], job, row.id,
        `${quest.emoji} Side Quest: ${title}`,
        `${quest.blurb} First one to do it takes ${QUEST_POINTS} points.`,
      );
      drawn.push(familyId);
    }

    if (drawn.length === 0) return Response.json({ skipped: 'every family already has one' });
    return Response.json({ job, drawn: drawn.length });
  }

  return Response.json({ error: `unknown job: ${job}` }, { status: 400 });
});
