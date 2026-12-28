/*
 * VRCX Status Report
 *
 * Adds a "Status Report" entry to VRCX's left sidebar (next to Tools). It opens a panel with:
 *   - Report:   filter friends by status, how long it's stayed the same, share of time in a
 *               status and last online, with each friend's status history as a coloured bar,
 *               then unfriend the selection after 4 separate confirmations (2 for under 10 people)
 *   - Removed:  everyone no longer a friend, with "send friend request" to undo
 *
 * Install: copy to %AppData%\VRCX\custom.js and restart VRCX.  Shortcut: Ctrl+Shift+O.
 *
 * Reads VRCX's database with SELECT. The only things it ever changes are unfriending,
 * only after the confirmations, and the matching Friend Log entry VRCX itself would add.
 * Relies on VRCX internals (SQLite.Execute,
 * window.$pinia, window.webApiService, the sidebar markup) that aren't an official API,
 * so a VRCX update may break parts of it.
 *
 * Copyright (C) 2026 AizenDove
 * https://github.com/AizenDove/vrcx-status-report
 *
 * This program is free software: you can redistribute it and/or modify it under the terms
 * of the GNU General Public License as published by the Free Software Foundation, either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details: https://www.gnu.org/licenses/gpl-3.0
 */
(function () {
    'use strict';
    const HOST_ID = 'orange-report-host';
    // VRCX can re-run custom.js: clean up a previous copy first
    document.getElementById(HOST_ID)?.remove();
    document.querySelectorAll('[data-orange-nav]').forEach((n) => n.remove());
    if (window.__orangeReport) {
        document.removeEventListener('keydown', window.__orangeReport.key);
        window.__orangeReport.observer?.disconnect();
        for (const t of window.__orangeReport.guardTypes || []) window.removeEventListener(t, window.__orangeReport.guard, true);
    }
    const state = (window.__orangeReport = {});

    const DAY = 86400000, MONTH = 30.44 * DAY;
    // pause between unfriends. VRCX's own Bulk Unfriend uses no pause; VRChat doesn't publish its limits,
    // so if VRChat answers 429 (too many requests) the run waits and slows itself down automatically.
    const SPEEDS = {
        fast: { ms: 0, label: "Fast: no pause (same as VRCX's own Bulk Unfriend)" },
        normal: { ms: 1000, label: 'Normal: 1 second between each' },
        careful: { ms: 4000, label: 'Careful: 4 seconds between each' },
    };
    const TEST_DELAY = window.__orangeReportDelayMs;
    const API = 'https://api.vrchat.cloud/api/1';
    // VRChat's own status colours: Online = green, Join Me = blue, Ask Me = orange, Busy = red
    const COLORS = { active: '#51e57e', 'join me': '#42caff', 'ask me': '#e88134', busy: '#e83f3f', offline: '#6b6b78', unknown: '#8a8a96' };
    const LABEL = { active: 'Green', 'join me': 'Blue', 'ask me': 'Orange', busy: 'Red', unknown: 'Unknown' };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // the filter sliders: months (12 = "12+"), and hours together (100 = "100+")
    const SLIDERS = {
        join: { title: 'Availability', lo: 0, hi: 100, step: 5, dMin: 0, dMax: 100, ticks: [0, 25, 50, 75, 100], tick: (m) => m + '%',
            text: (r) => joinText(r) },
        same: { title: 'Status unchanged for', lo: 1, hi: 12, step: 1, dMin: 1, dMax: 12, ticks: [1, 3, 6, 9, 12], tick: (m) => (m === 12 ? '12+' : m) },
        off: { title: 'Not online for', lo: 1, hi: 12, step: 1, dMin: 1, dMax: 12, ticks: [1, 3, 6, 9, 12], tick: (m) => (m === 12 ? '12+' : m) },
        together: { title: 'Time together', lo: 0, hi: 100, step: 10, dMin: 0, dMax: 100, ticks: [0, 20, 40, 60, 80, 100], tick: (m) => (m === 100 ? '100+' : m),
            text: (r) => togetherText(r) },
    };

    const sliderHtml = (k) => {
        const c = SLIDERS[k];
        return `<div class="fsec off${k === 'join' ? '' : ' adv'}" id="${k}Row"><h4><label><input type="checkbox" id="${k}On"> ${c.title}</label><span class="rlabel" id="${k}Label"></span></h4>
        ${c.hint ? `<div class="hint">${c.hint}</div>` : ''}
        <div class="range"><div class="track"></div><div class="fill" id="${k}Fill"></div>
          <input type="range" id="${k}Min" min="${c.lo}" max="${c.hi}" step="${c.step}" value="${c.dMin}">
          <input type="range" id="${k}Max" min="${c.lo}" max="${c.hi}" step="${c.step}" value="${c.dMax}"></div>
        <div class="ticks">${c.ticks.map((m) => `<span style="left:calc(8px + ${(m - c.lo) / (c.hi - c.lo)} * (100% - 16px))">${c.tick(m)}</span>`).join('')}</div>
      </div>`;
    };

    // ======================= data =======================
    async function sql(query) {
        const rows = await SQLite.Execute(query, null);
        // VRCX returns empty database values as {} objects: turn those into null
        const cell = (v) => (v === null || v === undefined || typeof v === 'object' ? null : v);
        return Array.from(rows || [], (r) => (Array.isArray(r) ? r : Object.values(r)).map(cell));
    }
    function stores() {
        const p = window.$pinia;
        return p ? Object.values(p).filter((s) => s && typeof s === 'object') : [];
    }
    function findStore(test) {
        for (const s of stores()) { try { if (test(s)) return s; } catch (e) { /* ignore */ } }
        return null;
    }
    const currentUserId = () => findStore((s) => typeof s.currentUser?.id === 'string')?.currentUser.id || null;
    const liveFriends = () => findStore((s) => s.friends instanceof Map)?.friends || null;

    // VRCX only writes a status down when it CHANGES while VRCX is running, and only writes a session
    // when someone goes offline while VRCX is running. So once a minute, note what VRCX shows live:
    // s = status changes per friend, o = sessions still going, c = sessions cut short by closing VRCX.
    // A session is [from, to, private?, in that place since].
    const LOG_KEY = 'orangeReport.log', LOG_GAP = 3 * 60000;
    function readLog() {
        let o = {};
        try { o = JSON.parse(localStorage.getItem(LOG_KEY) || '{}') || {}; } catch (e) { /* start over */ }
        return { s: o.s || {}, o: o.o || {}, c: o.c || {} };
    }
    // 1 = private, 0 = somewhere you could see, null = not known (offline, travelling)
    // VRChat reports everyone on Orange or Red as "private", wherever they really are.
    function isPrivate(loc) {
        if (typeof loc !== 'string' || !loc || /^(offline|traveling)/.test(loc)) return null;
        return /^private/.test(loc) || loc.includes('~private(') ? 1 : 0;
    }
    const isOnline = (entry) => entry?.state === 'online' || entry?.ref?.state === 'online';
    function sampleLive() {
        const live = liveFriends();
        if (!live?.size) return;
        const log = readLog(), now = Date.now();
        for (const [id, entry] of live) {
            const ref = entry?.ref, on = isOnline(entry), st = ref?.status;
            const since = Math.min(Number(ref?.$online_for) || now, now); // VRCX has watched this session since then
            if (log.o[id] && now - log.o[id][1] > LOG_GAP) { (log.c[id] ||= []).push(log.o[id]); delete log.o[id]; }
            if (st && st !== 'offline' && st !== 'unknown' && LABEL[st] && (on || entry.state === 'active')) {
                const l = log.s[id] ||= [];
                if (l.at(-1)?.[1] !== st) l.push([on && !log.o[id] ? Math.max(since, l.at(-1)?.[0] || 0) : now, st]);
            }
            if (!on) { delete log.o[id]; continue; } // VRCX itself records the finished session
            const from = log.o[id] ? log.o[id][0] : since;
            log.o[id] = [from, now, isPrivate(ref?.location), Math.min(Math.max(Number(ref?.$location_at) || now, from), now)];
        }
        try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch (e) { console.warn('[orange-report] could not save the status log', e); }
    }
    // overlapping [from, to] ranges joined together; gaps up to `gap` ms are bridged
    function mergeRanges(list, gap = 0) {
        const out = [];
        for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
            const last = out.at(-1);
            if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b); else out.push([a, b]);
        }
        return out;
    }
    // one friend's status changes: VRCX's log plus ours, without repeats
    function mergeHist(db, own) {
        const extra = (own || []).filter(([t, st]) => !db.some((e) => e.s === st && Math.abs(e.t - t) < 2 * 60000)).map(([t, st]) => ({ t, s: st, own: true }));
        const all = [...db, ...extra].filter((x) => x.t).sort((a, b) => a.t - b.t), out = [];
        all.forEach((e, i) => {
            // VRCX says they changed FROM something else right after: ours was dated too early
            if (e.own && all[i + 1]?.prev && all[i + 1].prev !== e.s) return;
            if (out.at(-1)?.s !== e.s) out.push(e);
        });
        return out;
    }

    function openUser(id) {
        const s = findStore((s) => typeof s.showUserDialog === 'function');
        if (s) { s.showUserDialog(id); hide(); return; }
        const url = 'https://vrchat.com/home/user/' + encodeURIComponent(id);
        if (window.AppApi?.OpenLink) AppApi.OpenLink(url); else window.open(url, '_blank');
    }

    async function pickPrefix() {
        const names = (await sql("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%\\_feed_status' ESCAPE '\\'"))
            .map((r) => String(r[0]).slice(0, -'_feed_status'.length));
        const me = currentUserId()?.replace(/[_-]/g, '');
        return names.includes(me) ? me : names[0];
    }

    const ts = (s) => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };

    async function load() {
        const p = await pickPrefix();
        if (!p) throw new Error('No VRCX feed tables found');
        const rows = await sql(`
            WITH st AS (
                SELECT user_id, status, status_description, created_at,
                       ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) rn
                FROM "${p}_feed_status"),
            oo AS (
                SELECT user_id, type, created_at,
                       ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) rn
                FROM "${p}_feed_online_offline")
            SELECT f.user_id, f.display_name, st.status, st.status_description, st.created_at, oo.type, oo.created_at
            FROM "${p}_friend_log_current" f
            LEFT JOIN st ON st.user_id = f.user_id AND st.rn = 1
            LEFT JOIN oo ON oo.user_id = f.user_id AND oo.rn = 1`);
        const startRow = await sql(`SELECT MIN(t) FROM (
            SELECT MIN(created_at) t FROM "${p}_feed_status" UNION ALL
            SELECT MIN(created_at) FROM "${p}_feed_online_offline")`);
        sampleLive();
        const log = readLog();
        const firstOwn = Math.min(...Object.values(log.s).map((l) => l[0]?.[0] || Infinity));
        let start = Math.min(ts(startRow[0]?.[0]) || Infinity, firstOwn);
        // full status history
        const hist = new Map();
        for (const [uid, at, s, prev] of await sql(`SELECT user_id, created_at, status, previous_status FROM "${p}_feed_status" ORDER BY created_at`)) {
            if (!hist.has(uid)) hist.set(uid, []);
            hist.get(uid).push({ t: ts(at), s, prev });
        }
        // when each friend was online: VRCX stores the session length on the row for going offline
        const sessions = new Map();
        const addSession = (id, a, b) => { if (!(b > a)) return; if (!sessions.has(id)) sessions.set(id, []); sessions.get(id).push([a, b]); };
        // where they were: [from, to, private?]. VRCX writes a row when someone moves (with the place they
        // left and how long they were there) and when they go offline (with the last place).
        const places = new Map(), lastMove = new Map();
        const addPlace = (id, a, b, k) => { if (!(b > a) || k === null || k === undefined) return; if (!places.has(id)) places.set(id, []); places.get(id).push([a, b, k]); };
        for (const [uid, at, loc, ms, off] of await sql(`
            SELECT user_id, created_at, previous_location, time, 0 FROM "${p}_feed_gps"
            UNION ALL SELECT user_id, created_at, location, time, 1 FROM "${p}_feed_online_offline" WHERE type = 'Offline'
            ORDER BY 2`)) {
            const end = ts(at), len = Number(ms);
            if (!end) continue;
            if (len > 0) addPlace(uid, off ? Math.max(end - len, lastMove.get(uid) || 0) : end - len, end, isPrivate(loc));
            if (off && len > 0) addSession(uid, end - len, end);
            lastMove.set(uid, end);
        }
        for (const [id, l] of Object.entries(log.c)) for (const [a, b, k, ks] of l) { addSession(id, a, b); addPlace(id, ks, b, k); }
        for (const [id, [a, b, k, ks]] of Object.entries(log.o)) { addSession(id, a, b); addPlace(id, ks, b, k); }
        for (const l of sessions.values()) for (const [a] of l) start = Math.min(start, a); // a session starts before the row that records it
        if (start === Infinity) start = null;
        // VRCX's game log: one row each time someone joins/leaves the instance you're in.
        // "time" on the leave row is how long you were together; distinct locations = joins.
        const agg = `SUM(CASE WHEN typeof(time) IN ('integer','real') THEN time ELSE 0 END), COUNT(DISTINCT location), MAX(created_at)`;
        const byId = new Map(), byName = new Map();
        for (const [uid, ms, joins, last] of await sql(`SELECT user_id, ${agg} FROM gamelog_join_leave WHERE user_id IS NOT NULL AND user_id != '' GROUP BY user_id`))
            byId.set(uid, { ms: Number(ms) || 0, joins: Number(joins) || 0, last: ts(last) || 0 });
        // older log rows may have only a display name, no user id
        for (const [dn, ms, joins, last] of await sql(`SELECT display_name, ${agg} FROM gamelog_join_leave WHERE user_id IS NULL OR user_id = '' GROUP BY display_name`))
            byName.set(dn, { ms: Number(ms) || 0, joins: Number(joins) || 0, last: ts(last) || 0 });
        const togetherFor = (id, ...names) => {
            const parts = [byId.get(id), ...new Set(names.filter(Boolean))].map((x) => (typeof x === 'string' ? byName.get(x) : x)).filter(Boolean);
            const last = Math.max(0, ...parts.map((x) => x.last));
            return {
                togetherMs: parts.reduce((a, x) => a + x.ms, 0),
                joins: parts.reduce((a, x) => a + x.joins, 0),
                lastTogether: last || null,
            };
        };
        // Mutual friends: VRCX's mutual graph (Charts > Mutual Friends). For each friend VRCX has
        // fetched, it stores that friend's full list of mutuals, so their count is exact.
        // For friends not fetched yet, the only clue is how many fetched friends list them,
        // which is just a lower bound (that's all VRCX's own friend-list column shows).
        const BLANK = 'usr_00000000-0000-0000-0000-000000000000';
        const ownList = new Map(), listedBy = new Map(), fetchedIds = new Set(), hiddenIds = new Set();
        try {
            for (const [fid, n] of await sql(`SELECT friend_id, COUNT(*) FROM "${p}_mutual_graph_links" WHERE mutual_id != '${BLANK}' GROUP BY friend_id`)) ownList.set(fid, Number(n) || 0);
            for (const [mid, n] of await sql(`SELECT mutual_id, COUNT(*) FROM "${p}_mutual_graph_links" GROUP BY mutual_id`)) listedBy.set(mid, Number(n) || 0);
            for (const [fid] of await sql(`SELECT friend_id FROM "${p}_mutual_graph_friends"`)) fetchedIds.add(fid);
            // people who hide their mutual friends on VRChat: VRCX can't fetch their list at all
            try { for (const [fid] of await sql(`SELECT friend_id FROM "${p}_mutual_graph_meta" WHERE opted_out = 1`)) hiddenIds.add(fid); } catch (e) { /* older VRCX */ }
        } catch (e) { /* older VRCX without the mutual graph */ }
        for (const id of ownList.keys()) fetchedIds.add(id);
        const live = liveFriends();
        const now = Date.now();
        const friends = rows.map(([id, name, dbStatus, dbText, since, ev, evAt]) => {
            const entry = live?.get(id), ref = entry?.ref || {};
            const h = mergeHist(hist.get(id) || [], log.s[id]), lastH = h.at(-1);
            let status = lastH?.s || dbStatus || 'unknown', text = dbText || '', sinceT = lastH ? lastH.t : ts(since);
            // we only saw it already set (or it changed while VRCX was closed): it started earlier than this
            const atLeast = !!lastH && (!!lastH.own || (h.length === 1 && (!lastH.prev || lastH.prev === lastH.s)));
            // VRCX's live data wins; if it disagrees with the log, we don't know when it changed.
            // Offline friends report "offline" there, so keep their last known status instead.
            const liveStatus = ref.status && ref.status !== 'offline' && LABEL[ref.status] ? ref.status : null;
            if (liveStatus && liveStatus !== status) { status = liveStatus; sinceT = null; }
            if (typeof ref.statusDescription === 'string' && ref.statusDescription) text = ref.statusDescription;
            const online = isOnline(entry);
            const seenT = Math.max(ts(evAt) || 0, ts(ref.last_login) || 0, ts(ref.last_activity) || 0, ...(sessions.get(id) || []).map((x) => x[1])) || null;
            return {
                id, name: ref.displayName || name || id, status, text,
                sinceMs: sinceT ? now - sinceT : -1,
                atLeast: !!sinceT && atLeast,
                online,
                seenMs: online ? 0 : seenT ? now - seenT : Infinity,
                lastEvent: ev,
                fav: !!entry?.isVIP,
                hist: h,
                sessions: mergeRanges(sessions.get(id) || []),
                ...togetherFor(id, name, ref.displayName),
                mutuals: fetchedIds.has(id) && !(hiddenIds.has(id) || ref.$mutualOptedOut === true) ? ownList.get(id) || 0 : Math.max(listedBy.get(id) || 0, typeof ref.$mutualCount === 'number' ? ref.$mutualCount : 0),
                mutualsExact: fetchedIds.has(id) && !(hiddenIds.has(id) || ref.$mutualOptedOut === true),
                mutualsHidden: hiddenIds.has(id) || ref.$mutualOptedOut === true,
            };
        });
        // people VRCX's Friend Log recorded as unfriended (by you or by them) who aren't friends again
        const current = new Set(friends.map((f) => f.id));
        const seenIds = new Set();
        const removed = [];
        for (const [uid, name, at] of await sql(`SELECT user_id, display_name, created_at FROM "${p}_friend_log_history" WHERE type = 'Unfriend' ORDER BY created_at DESC`)) {
            if (!uid || current.has(uid) || seenIds.has(uid)) continue;
            seenIds.add(uid);
            removed.push({ id: uid, name: String(name || uid), at: ts(at) });
        }
        // Share of ONLINE time in each status. A status stays set while someone is offline, but that
        // says nothing about how they use VRChat, so offline time doesn't count.
        const t0 = start || now - 365 * DAY;
        const scores = readScores();
        for (const f of friends) {
            const tot = {}; let known = 0;
            for (const sg of segments(f, t0, now)) {
                if (!LABEL[sg.s] || sg.s === 'unknown') continue;
                for (const [a, b] of f.sessions) {
                    const d = Math.min(b, sg.b) - Math.max(a, sg.a);
                    if (d > 0) { tot[sg.s] = (tot[sg.s] || 0) + d; known += d; }
                }
            }
            f.share = {};
            for (const k in tot) f.share[k] = tot[k] / known;
            f.onlineMs = known; // online time with a known status
            // Private time, whatever their status. open* = only while Green or Blue, where being
            // private is their own choice (Orange and Red always look private).
            const pv = { ms: 0, total: 0, openMs: 0, openTotal: 0 };
            const segs = segments(f, t0, now); let upTo = 0;
            for (const [a0, b, k] of (places.get(f.id) || []).sort((x, y) => x[0] - y[0])) {
                const a = Math.max(a0, upTo); if (b <= a) continue;
                upTo = b; pv.total += b - a; if (k) pv.ms += b - a;
                for (const sg of segs) {
                    if (sg.s !== 'active' && sg.s !== 'join me') continue;
                    const d = Math.min(b, sg.b) - Math.max(a, sg.a);
                    if (d > 0) { pv.openTotal += d; if (k) pv.openMs += d; }
                }
            }
            f.pv = pv;
            f.places = places.get(f.id) || [];
            f.join = scoreFrom(scores.s[f.id] ||= joinTime(f, segs, places.get(f.id) || []));
            f.priv = pv.total < MIN_DATA ? -1 : Math.round((pv.ms / pv.total) * 100);
            f.privSort = f.priv;
        }
        saveScores(scores);
        const mutualFetched = friends.filter((f) => f.mutualsExact).length;
        let mutualAt = null;
        try { mutualAt = ts((await sql(`SELECT MAX(last_fetched_at) FROM "${p}_mutual_graph_meta"`))[0]?.[0]); } catch (e) { /* older VRCX */ }
        return { friends, start, removed, mutualFetched, mutualAt };
    }

    // ======================= availability =======================
    // How likely you can join this friend straight away, 0-100: the share of their online time that was
    //   joinable:     Blue (Join Me) anywhere, or Green somewhere you can see (public, friends, group)
    //   not joinable: Green in private, Orange or Red
    // Every hour counts the same, however long ago: a month of each is 50%.
    // Worked out once an hour: the first time the panel loads in a clock hour. Until the next hour it stays put.
    const SCORE_KEY = 'orangeReport.availability', thisHour = () => new Date().toISOString().slice(0, 13);
    function readScores() {
        let d = null;
        try { d = JSON.parse(localStorage.getItem(SCORE_KEY)); } catch (e) { /* work it out again */ }
        return d?.hour === thisHour() && d.s ? d : { hour: thisHour(), s: {} };
    }
    function saveScores(d) { try { localStorage.setItem(SCORE_KEY, JSON.stringify(d)); } catch (e) { /* just worked out again next time */ } }
    function joinTime(f, segs, places) {
        const w = { blue: 0, open: 0, hidden: 0, closed: 0 };
        const add = (kind, a, b) => { if (b > a) w[kind] += b - a; };
        for (const sg of segs) for (const [a, b] of f.sessions) {
            const x = Math.max(a, sg.a), y = Math.min(b, sg.b);
            if (y <= x) continue;
            if (sg.s === 'join me') add('blue', x, y);
            else if (sg.s === 'ask me' || sg.s === 'busy') add('closed', x, y);
            else if (sg.s === 'active') { // only counts where VRCX knows if they were in private
                let upTo = x;
                for (const [pa, pb, priv] of places) { const from = Math.max(pa, upTo), to = Math.min(pb, y); if (to > from) { add(priv ? 'hidden' : 'open', from, to); upTo = to; } }
            }
        }
        for (const k in w) w[k] = Math.round(w[k]);
        return w;
    }
    function scoreFrom(w) {
        const ms = w.blue + w.open + w.hidden + w.closed;
        if (ms < MIN_DATA) return { pct: -1, rank: 2, ms };
        return { pct: Math.round(((w.blue + w.open) / ms) * 100), parts: w, ms, rank: ms < LOW_DATA ? 1 : 0 };
    }

    // ======================= formatting =======================
    const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    function ago(ms) {
        const d = ms / DAY, p = (n, u) => `${n} ${u}${n === 1 ? '' : 's'}`;
        if (d >= 365) { const m = Math.floor((d % 365) / 30.4); return p(Math.floor(d / 365), 'year') + (m ? ', ' + p(m, 'month') : ''); }
        if (d >= 30.4) return p(Math.floor(d / 30.4), 'month');
        if (d >= 7) return p(Math.floor(d / 7), 'week');
        if (d >= 1) return p(Math.floor(d), 'day');
        const h = Math.floor(ms / 3600000); return h ? p(h, 'hour') : 'under an hour';
    }
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function fmtTogether(ms) {
        const m = Math.round(ms / 60000), h = Math.floor(m / 60);
        if (h >= 100) return `${h}h`;
        if (h) return `${h}h ${m % 60}m`;
        return `${m}m`;
    }
    function togetherCells(f) {
        if (!f.joins) return '<div class="muted">Never met</div><div class="muted">0</div>';
        const title = f.lastTogether ? ` title="Last together ${esc(fmtDate(f.lastTogether))}"` : '';
        return `<div${title}><b>${fmtTogether(f.togetherMs)}</b></div><div>${f.joins}</div>`;
    }
    function seenPhrase(f) {
        if (f.online) return '<span class="ok">Online now</span>';
        if (f.seenMs === Infinity) return `<span class="warn">Not seen online${start ? ' since ' + fmtDate(start) : ''}</span>`;
        return `<span class="${f.seenMs > 180 * DAY ? 'warn' : ''}">Last online ${ago(f.seenMs)} ago</span>`;
    }

    // ======================= UI =======================
    const host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' }); // keeps VRCX's styles and ours apart
    root.innerHTML = `
<style>
:host{--bg:#141417;--card:#1d1d22;--fg:#ececf1;--muted:#9a9aa8;--line:#2e2e37;--chip:#26262e;--warn:#ff6b6b;--ok:#4ade80;--danger:#dc2626;all:initial}
*{box-sizing:border-box;font-family:system-ui,"Segoe UI",sans-serif}
[hidden]{display:none!important}
.fab{position:fixed;right:16px;bottom:16px;z-index:99998;display:none;gap:7px;align-items:center;padding:7px 13px;border-radius:999px;
  border:1px solid var(--line);background:var(--card);color:var(--fg);font-size:13px;cursor:pointer;opacity:.8}
.fab.show{display:flex}
.dot{width:10px;height:10px;border-radius:50%;flex:none;display:inline-block}
.overlay{position:fixed;inset:0;z-index:99999;background:#000c;display:none;padding:10px}
.overlay.open{display:flex}
.panel{position:relative;background:var(--bg);color:var(--fg);width:100%;height:100%;border-radius:12px;border:1px solid var(--line);
  display:flex;flex-direction:column;overflow:hidden;font-size:13.5px;line-height:1.45}
.top{display:flex;align-items:center;gap:16px;padding:10px 16px;border-bottom:1px solid var(--line)}
.top .sub{flex:1;margin:0}
.main{flex:1;display:flex;min-height:0}
.filters{width:280px;flex:none;border-right:1px solid var(--line);overflow:auto;padding:14px 16px 20px;background:#17171b}
.fhead{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.fhead b{font-size:14px}
.link{background:none;border:0;color:var(--muted);cursor:pointer;font-size:12.5px;padding:2px 4px}
.link:hover{color:var(--fg);text-decoration:underline}
.filters input[type=text]{width:100%}
.fsec{margin-top:18px}
#filters.simple .adv,#filters:not(.simple) .smp{display:none}
.explain{margin-top:16px;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:var(--card);font-size:12px;line-height:1.5;color:var(--muted)}
.explain b{color:var(--fg);font-weight:600}
.explain p{margin:0 0 8px}
.explain ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.explain li{display:flex;justify-content:space-between}
.explain li b{font-variant-numeric:tabular-nums}
.explain hr{border:0;border-top:1px solid var(--line);margin:9px 0}
.modes{margin-bottom:16px}
.fsec h4{margin:0 0 8px;font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;display:flex;justify-content:space-between;align-items:center;gap:8px}
.fsec h4 label{display:flex;gap:7px;align-items:center;cursor:pointer}
.fsec label.opt{display:flex;gap:8px;align-items:center;color:var(--fg);font-size:13px;margin:6px 0;cursor:pointer}
.slist{display:flex;flex-direction:column;gap:2px}
.sitem{display:flex;align-items:center;gap:9px;width:100%;padding:6px 9px;border:0;border-radius:7px;background:none;color:var(--fg);font-size:13px;cursor:pointer;text-align:left}
.sitem:hover{background:var(--chip)}
.sitem.on{background:var(--chip);box-shadow:inset 3px 0 0 var(--fg)}
.sitem .n{margin-left:auto;color:var(--muted);font-size:12px}
.sitem small{color:var(--muted);font-size:11.5px}
.seg{display:grid;grid-template-columns:repeat(var(--cols,2),1fr);gap:4px}
.seg button{border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:7px;padding:5px 9px;font-size:12.5px;cursor:pointer}
.seg button:hover{border-color:var(--muted)}
.seg button.on{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.content{flex:1;display:flex;flex-direction:column;min-width:0}
.pills{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:10px 16px;min-height:44px}
.pill{display:inline-flex;align-items:center;gap:6px;background:var(--chip);border:1px solid var(--line);border-radius:999px;padding:3px 6px 3px 11px;font-size:12.5px}
.pill button{background:none;border:0;color:var(--muted);cursor:pointer;font-size:14px;line-height:1;padding:0 3px}
.pill button:hover{color:var(--fg)}
.tabs{display:flex;gap:4px}
.tab{background:none;border:0;color:var(--muted);font-size:16px;font-weight:600;padding:4px 10px;border-radius:7px;cursor:pointer}
.tab.on{color:var(--fg);background:var(--chip)}
.btn.mutB{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600;padding:8px 20px;font-size:14px}
.btn.mutB:hover{background:#1d4ed8}.btn.mutB:disabled{background:var(--chip);border-color:var(--line);color:var(--muted);cursor:default}
.btn.mutB.busy{background:var(--chip);border-color:#2563eb;color:var(--fg)}
.mutB .mprog{display:inline-block;width:70px;height:5px;border-radius:3px;background:var(--line);margin-left:8px;vertical-align:middle;overflow:hidden}
.mutB .mprog i{display:block;height:100%;background:#2563eb}
.mchoice{display:flex;flex-direction:column;gap:10px;margin-top:12px}
.mchoice button{text-align:left;padding:12px 14px;border-radius:9px;font-size:14px}
.mchoice .mutB:not(:disabled) small{color:#dbe6ff!important}
.mchoice button small{display:block;color:var(--muted);font-weight:400;font-size:12px;margin-top:3px}
.btn{border:1px solid var(--line);background:var(--chip);color:var(--fg);border-radius:8px;padding:6px 12px;cursor:pointer;font-size:13px}
.btn:disabled{opacity:.45;cursor:not-allowed}
.btn.danger{background:var(--danger);border-color:var(--danger);color:#fff;font-weight:600}
.sub{color:var(--muted);font-size:12.5px;margin:3px 0 10px}
.controls{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.fsec.off .range,.fsec.off .ticks,.fsec.off .rlabel{opacity:.35}
.range{position:relative;width:100%;height:22px}
.range .track,.range .fill{position:absolute;top:9px;height:4px;border-radius:2px}
.range .track{left:0;right:0;background:var(--line)}
.range .fill{background:var(--fg)}
.range input{position:absolute;left:0;top:0;width:100%;height:22px;margin:0;background:none;pointer-events:none;-webkit-appearance:none;appearance:none}
.range input::-webkit-slider-runnable-track{height:22px;background:transparent}
.range input::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;width:16px;height:16px;margin-top:3px;border-radius:50%;background:var(--fg);border:2px solid var(--bg);box-shadow:0 0 0 1px var(--line);cursor:pointer}
.ticks{position:relative;width:100%;height:12px;font-size:10px;color:var(--muted)}
.ticks span{position:absolute;transform:translateX(-50%)}
.hint{font-size:11.5px;color:var(--muted);margin:-2px 0 6px}
.rlabel{color:var(--fg);text-transform:none;letter-spacing:0;font-size:12.5px}
.controls label{color:var(--muted);font-size:12.5px;display:flex;gap:6px;align-items:center}
.chip{border:1px solid var(--line);background:var(--chip);color:var(--fg);border-radius:999px;padding:4px 11px;cursor:pointer;font-size:12.5px}
.chip.on{background:var(--fg);color:var(--bg)}
input,select{font-size:13px;padding:5px 9px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
input[type=text]{flex:1;min-width:140px}
input[type=checkbox]{accent-color:var(--danger)}
.body{overflow:auto;flex:1}
.row{display:grid;grid-template-columns:26px minmax(0,1.2fr) minmax(0,.7fr) minmax(0,.6fr) minmax(0,1fr) minmax(0,.6fr) minmax(0,.4fr) minmax(0,.45fr);gap:4px 14px;padding:6px 18px;border-top:1px solid var(--line);align-items:center}
.row.r5{grid-template-columns:26px minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)}
.head{position:sticky;top:0;z-index:1;background:var(--bg);font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;border-top:0}
.head div{cursor:pointer;user-select:none}
.name{display:flex;gap:8px;align-items:center;min-width:0}
.name a{color:inherit;font-weight:600;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.name a:hover{text-decoration:underline}
.star{color:#facc15;font-size:12px}
.muted,.txt{color:var(--muted)}.txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.warn{color:var(--warn);font-weight:600}.ok{color:var(--ok);font-weight:600}
.msg{padding:30px;text-align:center;color:var(--muted)}
.bar{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 18px;border-top:1px solid var(--line);background:var(--card)}
.runbar{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:100000;width:min(520px,calc(100vw - 32px));display:none;
  background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 24px #0008;padding:8px 10px;color:var(--fg);font:13px/1.4 system-ui,sans-serif}
.runbar.show{display:block}
.runbar .rtop{display:flex;align-items:center;gap:8px}
.runbar .rtxt{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.runbar .btn{padding:3px 10px;font-size:12px}
.runbar .prog{margin:7px 0 0;height:5px}
.runbar .log{margin-top:8px;max-height:160px}
.tourB{margin-left:6px;border:1px solid var(--line)}
.tourHole{position:fixed;z-index:20;border-radius:9px;border:2px solid var(--fg);box-shadow:0 0 0 9999px #000a;pointer-events:none;transition:all .18s ease;display:none}
.tourCard{position:fixed;z-index:21;width:330px;background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 30px #000a;padding:12px 14px;display:none}
.tourCard h3{margin:2px 0 6px;font-size:15px}
.tourCard p{margin:0 0 6px;font-size:13px;line-height:1.5}
.tourCard .tstep{font-size:11.5px;color:var(--muted)}
.tourCard .tdots{display:flex;gap:4px;margin:10px 0 2px}.tourCard .tdots i{flex:1;height:3px;border-radius:2px;background:var(--line)}.tourCard .tdots i.on{background:var(--fg)}
.tourCard .actions{margin-top:10px}
.tourBlock{position:fixed;inset:0;z-index:19;display:none}
.modal{position:absolute;inset:0;background:#000b;display:none;align-items:center;justify-content:center;padding:20px;z-index:5}
.modal.open{display:flex}
.box{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:20px 22px;width:min(560px,100%);max-height:90%;overflow:auto}
.box h3{margin:0 0 4px;font-size:17px}
.steps{display:flex;gap:5px;margin:2px 0 14px}.steps i{flex:1;height:4px;border-radius:2px;background:var(--line)}.steps i.on{background:var(--danger)}
.box p{margin:8px 0}
.names{max-height:180px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:12.5px;margin:8px 0}
.box input[type=text]{width:100%;margin-top:6px}
.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.prog{height:8px;background:var(--line);border-radius:4px;overflow:hidden;margin:10px 0}.prog div{height:100%;background:var(--danger);width:0}
.tl{display:flex;align-items:center;gap:12px;grid-column:2/-1}
.hist{position:relative;flex:1;min-width:0;height:16px;cursor:crosshair}
.hist .st{position:absolute;left:0;right:0;bottom:0;height:5px;border-radius:0 0 3px 3px;opacity:.75}
.hist .up{position:absolute;left:0;right:0;top:0;bottom:5px;border-radius:3px 3px 0 0;opacity:.75}
.hist:hover .st,.hist:hover .up{opacity:1}
.pn{flex:0 0 88px;white-space:nowrap;font-variant-numeric:tabular-nums}
.row .tlh{grid-column:2/-1}
.row:not(.head):hover{background:rgba(255,255,255,.035)}
.pcell{white-space:nowrap;font-variant-numeric:tabular-nums}
/* wide windows: everything on one line, details packed on the left, the history bar fills the rest */
#list{container-type:inline-size}
#list.nobars .hist{display:none}
#list.simple .row{grid-template-columns:26px minmax(0,1.4fr) minmax(0,.8fr) minmax(0,.8fr) minmax(0,.5fr) minmax(0,.5fr);padding:8px 18px}
.jc{font-weight:700;font-variant-numeric:tabular-nums}.jc.low{opacity:.6}
#list.simple .jc{font-size:15px}
@container (min-width:1250px){
  #list:not(.simple) .row:not(.r5){grid-template-columns:26px minmax(120px,1.2fr) minmax(100px,.65fr) minmax(84px,.55fr) minmax(150px,1.1fr) minmax(90px,.7fr) minmax(46px,.35fr) minmax(64px,.45fr) 28%;gap:4px 18px}
  #list.nobars:not(.simple) .row:not(.r5){grid-template-columns:26px minmax(120px,1.2fr) minmax(100px,.65fr) minmax(84px,.55fr) minmax(150px,1.3fr) minmax(90px,.75fr) minmax(46px,.35fr) minmax(64px,.45fr) minmax(92px,.55fr)}
  .row .tl,.row .tlh{grid-column:auto}
}

.sum{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px}
.sum b{color:var(--fg)}
.pbar{flex:0 0 46px;height:6px;border-radius:3px;background:var(--line);overflow:hidden}.pbar i{display:block;height:100%}
.sw{width:14px;height:9px;border-radius:2px;display:inline-block}
.tip{position:fixed;z-index:10;pointer-events:none;background:var(--card);border:1px solid var(--line);border-radius:7px;padding:6px 9px;font-size:12px;display:none;max-width:280px}
.log{font-size:12px;color:var(--muted);max-height:220px;overflow:auto;background:var(--card);border-radius:8px;padding:8px 10px}
</style>
<div class="runbar" id="runbar"><div class="rtop"><span class="rtxt" id="pt"></span>
  <button class="btn" id="logB">Log</button><button class="btn" id="openB">Open</button><button class="btn danger" id="stopB">Stop</button></div>
  <div class="prog"><div id="pg"></div></div><div class="log" id="plog" hidden></div></div>
<button class="fab" title="Ctrl+Shift+O"><span class="dot" style="background:${COLORS['ask me']}"></span>Status report</button>
<div class="overlay"><div class="panel">
  <div class="top">
    <div class="tabs"><button class="tab on" data-tab="report">Report</button><button class="tab" data-tab="removed">Removed</button><button class="tab tourB" data-act="tour" title="A short guided tour of the panel">Tutorial</button></div>
    <div class="sub" id="sub"></div>
    <span><button class="btn mutB" data-act="mutuals" title="Fetch who your friends' mutual friends are, using VRCX's own fetch (same as Charts → Mutual Friends)">Update mutual friends</button> <button class="btn" data-act="refresh">Refresh</button> <button class="btn" data-act="close">Close</button></span>
  </div>
  <div class="main">
    <aside class="filters" id="filters">
      <div class="seg modes" id="modeRow" data-for="mode"><button data-v="simple" title="Just the availability">Simple</button><button data-v="advanced" title="All filters and columns">Advanced</button></div><input type="hidden" id="mode" value="simple">
      <div class="fhead"><b>Filters</b><button class="link" data-act="reset">Reset all</button></div>
      <input type="text" id="q" placeholder="Search name">
      ${['join'].map(sliderHtml).join('')}
      <div class="explain smp" id="explain">
        <p><b>Availability</b> is how often you can join someone <b>while they're online</b>. Offline time doesn't count. Updated every hour.</p>
        <ul><li>Usually joinable<b style="color:${COLORS.active}">60–100%</b></li>
          <li>Sometimes<b style="color:#e8c234">30–59%</b></li>
          <li>Rarely or never<b style="color:#ff6b6b">0–29%</b></li>
          <li>Not enough data yet<b style="color:var(--muted)">N/A</b></li></ul>
        <hr>
        <p><b>Counts as joinable:</b> Blue, or Green somewhere you can see.</p>
        <p style="margin:0"><b>Doesn't count:</b> Orange, Red, or Green in private.</p>
      </div>
      <div class="fsec adv"><h4>Status</h4><div class="slist" id="chips"></div></div>
      ${['same', 'off', 'together'].map(sliderHtml).join('\n')}
      <div class="fsec adv" id="skipRow"><h4>Protection</h4>
        <label class="opt" title="Their status has mostly stayed the same only because they've been offline since setting it, e.g. orange for 3 months and offline for 3 months: they likely just forgot to change it before logging off"><input type="checkbox" id="skipStale" checked> Never select anyone who went offline with that status</label>
        <label class="opt"><input type="checkbox" id="skipFav" checked> Never select favorites</label>
        <label class="opt"><input type="checkbox" id="skipOnline" checked> Never select anyone online now</label>
      </div>
      <div class="fsec adv" id="viewRow"><h4>View</h4>
        <label class="opt"><input type="checkbox" id="showBars" checked> Show status history bars</label>
      </div>
    </aside>
    <aside class="filters" id="removedTop" hidden>
      <div class="fhead"><b>Filters</b></div>
      <input type="text" id="rq" placeholder="Search name">
      <div class="fsec"><h4>Removed</h4><div class="seg" data-for="rWhen"><button data-v="0">Any time</button><button data-v="1">24 h</button><button data-v="7">7 days</button><button data-v="30">30 days</button></div><input type="hidden" id="rWhen" value="0"></div>
      <div class="fsec"><h4>Removed by</h4><label class="opt"><input type="checkbox" id="rMine"> Only Status Report</label></div>
      <div class="fsec"><p class="muted" style="font-size:12.5px;margin:0">From VRCX's Friend Log: everyone who stopped being your friend (you or they removed it) and isn't a friend again. To undo, send a friend request; they have to accept it.</p></div>
    </aside>
    <section class="content">
      <div id="reportTop"><div class="pills" id="pills"></div></div>
      <div class="body" id="list"><div class="msg">Loading...</div></div>
      <div class="bar" id="cBar">
        <span id="cCount" class="muted"></span>
        <span><button class="btn" data-act="selall">Select all</button> <button class="btn" data-act="selnone">Select none</button>
        <button class="btn danger" data-act="unfriend">Unfriend selected...</button></span>
      </div>
    </section>
  </div>
  <div class="modal" id="modal"><div class="box" id="box"></div></div>
  <div class="tip" id="tip"></div>
  <div class="tourBlock" id="tourBlock"></div><div class="tourHole" id="tourHole"></div>
  <div class="tourCard" id="tourCard"><div class="tstep" id="tStep"></div><h3 id="tTitle"></h3><div id="tText"></div>
    <div class="tdots" id="tDots"></div>
    <div class="actions"><button class="btn" id="tSkip">End tour</button><span style="flex:1"></span><button class="btn" id="tBack">Back</button><button class="btn" id="tNext">Next</button></div></div>
</div></div>`;

    const $ = (s) => root.querySelector(s);
    const overlay = $('.overlay');
    let F = [], R = [], start = null, loaded = false, tab = 'report';
    let filter = 'all', sortKey = 'join', sortDir = -1, loadedAt = Date.now();
    const selected = new Set(); // opt-in: nobody is ticked until you tick them
    let running = false;

    function hide() { overlay.classList.remove('open'); if (typeof endTour === 'function') endTour(); }
    async function show() { if (!running) selected.clear(); overlay.classList.add('open'); await refresh(loaded); }
    // Re-reads VRCX's data. quiet = keep the current list on screen while loading (no flicker).
    // Clicks during a reload are merged into one more reload afterwards.
    let loading = null, again = false;
    async function refresh(quiet = false) {
        if (running) return;
        if (loading) { again = true; return loading; }
        loading = (async () => {
            do { again = false; await reloadOnce(quiet); quiet = true; } while (again);
        })();
        try { await loading; } finally { loading = null; }
    }
    async function reloadOnce(quiet) {
        if (!quiet) $('#list').innerHTML = '<div class="msg">Loading...</div>';
        const scroll = $('#list').scrollTop;
        try {
            let mutualFetched;
            ({ friends: F, start, removed: R, mutualFetched, mutualAt } = await load());
            loaded = true; loadedAt = Date.now();
            $('#sub').textContent = `${F.length} friends` + (start ? ` · VRCX history starts ${fmtDate(start)}, so older status times are "at least"` : '')
                + ` · mutuals fetched for ${mutualFetched} of ${F.length} friends` + (mutualAt ? `, last updated ${fmtDate(mutualAt)}` : '');
            drawMutB();
            drawChips(); draw();
            if (quiet) $('#list').scrollTop = scroll;
        } catch (e) {
            console.error('[orange-report]', e);
            $('#list').innerHTML = '<div class="msg"></div>';
            $('#list .msg').textContent = 'Could not read VRCX data: ' + (e?.message || e);
        }
    }
    const isAdvanced = () => $('#mode').value === 'advanced';
    function setTab(t) {
        tab = t;
        if (!running) selected.clear(); // each tab starts with nobody selected
        root.querySelectorAll('.tab[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
        $('#reportTop').hidden = t === 'removed';
        $('#filters').hidden = t === 'removed';
        $('#removedTop').hidden = t !== 'removed';
        $('#skipRow').hidden = t !== 'report';
        $('#cBar').hidden = t === 'removed';
        draw();
    }
    const draw = () => (tab === 'removed' ? renderRemoved() : renderReport());

    // ---------- removed tab (the "bin") ----------
    const store = {
        get(k) { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
    };
    function renderRemoved() {
        const mine = new Set(store.get('orangeReport.removed').map((r) => r.id));
        const requested = new Set(store.get('orangeReport.requested'));
        const days = +$('#rWhen').value, q = $('#rq').value.toLowerCase(), onlyMine = $('#rMine').checked, now = Date.now();
        const rows = R.filter((r) => (!days || (r.at && now - r.at < days * DAY))
            && (!onlyMine || mine.has(r.id)) && (!q || r.name.toLowerCase().includes(q)));
        const L = $('#list'); L.className = 'body'; L.innerHTML = '';
        const head = document.createElement('div'); head.className = 'row head r5';
        head.innerHTML = `<div></div><div>Name · ${rows.length} shown</div><div>Removed</div><div>How</div><div></div>`;
        L.appendChild(head);
        const frag = document.createDocumentFragment();
        for (const r of rows) {
            const row = document.createElement('div'); row.className = 'row r5';
            const nm = document.createElement('div'); nm.className = 'name';
            nm.innerHTML = '<a title="Open profile"></a>';
            nm.querySelector('a').textContent = r.name; nm.querySelector('a').onclick = () => openUser(r.id);
            const btn = document.createElement('button'); btn.className = 'btn';
            if (requested.has(r.id)) { btn.textContent = 'Request sent'; btn.disabled = true; } else { btn.textContent = 'Send friend request'; btn.onclick = () => reAdd(r, btn); }
            const c4 = document.createElement('div'); c4.appendChild(btn);
            row.append(document.createElement('div'), nm);
            row.insertAdjacentHTML('beforeend', `<div>${r.at ? `${esc(fmtDate(r.at))} <span class="muted">(${ago(now - r.at)} ago)</span>` : '?'}</div>
                <div class="muted">${mine.has(r.id) ? 'Status Report' : 'Unfriended'}</div>`);
            row.appendChild(c4);
            frag.appendChild(row);
        }
        L.appendChild(frag);
        if (!rows.length) L.insertAdjacentHTML('beforeend', '<div class="msg">Nobody here.</div>');
    }
    async function reAdd(r, btn) {
        if (!window.webApiService?.execute) return;
        modal(`<h3>Send a friend request to ${esc(r.name)}?</h3><p>They'll get a normal friend request and have to accept it before you're friends again.</p>
            <div class="actions"><button class="btn" id="no">Cancel</button><button class="btn" id="yes">Send request</button></div>`);
        const ok = await new Promise((res) => { $('#no').onclick = () => res(false); $('#yes').onclick = () => res(true); });
        closeModal();
        if (!ok) return;
        btn.disabled = true; btn.textContent = 'Sending...';
        let status;
        try {
            status = (await window.webApiService.execute({
                url: `${API}/user/${encodeURIComponent(r.id)}/friendRequest`, method: 'POST',
                headers: { 'Content-Type': 'application/json;charset=utf-8' }, body: '{}',
            })).status;
        } catch (e) { status = String(e?.message || e); }
        if (status === 200) {
            store.set('orangeReport.requested', [...new Set([...store.get('orangeReport.requested'), r.id])]);
            btn.textContent = 'Request sent';
        } else { btn.disabled = false; btn.textContent = `Failed (${status}) - retry`; }
    }

    // ---------- timeline tab ----------
    const UNKNOWN_BG = '#3a3a44';
    // status segments from the start of VRCX's history until now
    function segments(f, t0, now) {
        const h = f.hist.filter((e) => e.t);
        if (!h.length) return [{ a: t0, b: now, s: 'unknown' }];
        const segs = [{ a: t0, b: h[0].t, s: h[0].prev || 'unknown' }];
        h.forEach((e, i) => segs.push({ a: e.t, b: i + 1 < h.length ? h[i + 1].t : now, s: e.s }));
        return segs.filter((s) => s.b > s.a);
    }
    function gradient(parts, t0, span, bg) {
        const pc = (t) => (((Math.min(Math.max(t, t0), t0 + span) - t0) / span) * 100).toFixed(3) + '%';
        const stops = [];
        let at = t0;
        for (const { a, b, c } of parts) {
            if (bg && a > at) stops.push(`${bg} ${pc(at)} ${pc(a)}`);
            stops.push(`${c} ${pc(a)} ${pc(b)}`);
            at = b;
        }
        if (bg && at < t0 + span) stops.push(`${bg} ${pc(at)} 100%`);
        return stops.length ? `linear-gradient(to right, ${stops.join(', ')})` : (bg || 'transparent');
    }
    // "Orange 74% · Blue 26%": the statuses they use most while online
    const summary = (f) => Object.entries(f.share).filter(([, v]) => v >= 0.01).sort((a, b) => b[1] - a[1]).slice(0, 2)
        .map(([st, v]) => `${LABEL[st] || st} ${Math.round(v * 100)}%`).join(' · ');
    // status colours, plain grey wherever they were offline (a status stays set while they're away)
    const OFFLINE_GREY = '#55565e';
    function barBackground(f, segs, t0, span, now) {
        const colours = gradient(segs.map((x) => ({ a: x.a, b: x.b, c: COLORS[x.s] && x.s !== 'unknown' ? COLORS[x.s] : UNKNOWN_BG })), t0, span, 'transparent');
        const gaps = []; let at = t0;
        for (const [a, b] of mergeRanges(f.sessions, span / 500)) { if (a > at) gaps.push({ a: at, b: Math.min(a, now), c: OFFLINE_GREY }); at = Math.max(at, b); }
        if (at < now) gaps.push({ a: at, b: now, c: OFFLINE_GREY });
        return `${gradient(gaps, t0, span, 'transparent')}, ${colours}`;
    }
    // the tall part: only while they were online somewhere you could see
    function barVisible(f, segs, t0, span) {
        const parts = [];
        for (const [a, b] of mergeRanges(f.places.filter((x) => x[2] === 0).map(([a, b]) => [a, b]), span / 500)) {
            for (const x of segs) {
                const from = Math.max(a, x.a), to = Math.min(b, x.b);
                if (to > from) parts.push({ a: from, b: to, c: COLORS[x.s] && x.s !== 'unknown' ? COLORS[x.s] : UNKNOWN_BG });
            }
        }
        return parts.length ? gradient(parts, t0, span, 'transparent') : 'none';
    }
    function showTip(e, f, segs, t0, span) {
        const rect = e.currentTarget.getBoundingClientRect();
        const t = t0 + ((e.clientX - rect.left) / rect.width) * span;
        const seg = segs.find((s) => t >= s.a && t <= s.b);
        const on = f.sessions.some(([a, b]) => t >= a - span / 500 && t <= b + span / 500);
        const pl = f.places.find(([a, b]) => t >= a - span / 500 && t <= b + span / 500);
        const where = !on ? 'Not recorded online then' : !pl ? 'Online, place not known' : pl[2] ? 'Online, in private' : 'Online, somewhere you could see';
        const tip = $('#tip');
        tip.innerHTML = `<b>${esc(f.name)}</b><br>${esc(fmtDate(t))}` +
            (seg ? `<br><span class="dot" style="background:${COLORS[seg.s] || UNKNOWN_BG}"></span> ${esc(LABEL[seg.s] || seg.s)}: ${esc(fmtDate(seg.a))} – ${seg.b >= Date.now() - 60000 ? 'now' : esc(fmtDate(seg.b))} (${ago(seg.b - seg.a)})<br><span class="muted">${where}</span>` : '');
        tip.style.display = 'block';
        const panel = root.querySelector('.panel').getBoundingClientRect();
        tip.style.left = Math.min(e.clientX + 14, panel.right - 290) + 'px';
        tip.style.top = (e.clientY + 16) + 'px';
    }

    // ---------- report tab ----------
    function drawChips() {
        // counts follow the other filters
        const c = $('#chips'); c.innerHTML = '';
        for (const s of ['all', 'join me', 'active', 'ask me', 'busy', 'unknown']) {
            const n = F.filter((f) => matchesFilter(f, s) && passesOther(f)).length;
            if (s === 'unknown' && !n && filter !== 'unknown') continue; // only show Unknown when there is any
            const b = document.createElement('button');
            b.className = 'sitem' + (filter === s ? ' on' : '');
            b.innerHTML = (s !== 'all' ? `<span class="dot" style="background:${COLORS[s]}"></span>` : '<span class="dot" style="background:none;border:1px solid var(--muted)"></span>')
                + `${esc(FILTER_LABEL[s])}${STATUS_NAME[s] ? ` <small>${esc(STATUS_NAME[s])}</small>` : ''}<span class="n">${n}</span>`;
            b.onclick = () => { filter = s; drawChips(); draw(); refresh(true); };
            c.appendChild(b);
        }
        syncSegs();
        drawPills();
    }
    // segmented buttons: each group stores its value in a hidden input
    function syncSegs() {
        root.querySelectorAll('.seg').forEach((g) => {
            const v = $('#' + g.dataset.for).value;
            g.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
        });
    }
    function setSeg(id, v) { $('#' + id).value = v; syncSegs(); $('#' + id).onchange?.(); }
    // the filters that are on, as removable pills above the list
    function drawPills() {
        const pills = [];
        const jr = joinRange();
        if (jr) pills.push([`Availability: ${joinText(jr)}`, () => setRange('join', null)]);
        if (filter !== 'all') pills.push([`Status: ${FILTER_LABEL[filter]}`, () => { filter = 'all'; }]);
        const same = sameRange();
        if (same) pills.push([`Same status for ${offlineText(same)}`, () => setRange('same', null)]);
        const off = offlineRange();
        if (off) pills.push([`Not online for ${offlineText(off)}`, () => setOffline(null)]);
        const tg = togetherRange();
        if (tg) pills.push([tg.max === 0 ? 'Never met' : `Time together: ${togetherText(tg)}`, () => setRange('together', null)]);
        const q = $('#q').value.trim();
        if (q) pills.push([`Name: “${q}”`, () => { $('#q').value = ''; }]);
        const box = $('#pills'); box.innerHTML = '';
        if (!pills.length) { box.innerHTML = '<span class="muted">' + (isAdvanced() ? 'No filters. Pick some on the left to find people to remove.' : 'Everyone is shown. Use the availability filter on the left to narrow it down.') + '</span>'; return; }
        for (const [label, clear] of pills) {
            const el = document.createElement('span'); el.className = 'pill';
            el.textContent = label;
            const x = document.createElement('button'); x.textContent = '×'; x.title = 'Remove filter';
            x.onclick = () => { clear(); drawChips(); draw(); refresh(true); };
            el.appendChild(x); box.appendChild(el);
        }
        if (pills.length > 1) {
            const all = document.createElement('button'); all.className = 'link'; all.textContent = 'Clear all';
            all.onclick = resetFilters; box.appendChild(all);
        }
    }
    function resetFilters() {
        filter = 'all'; $('#q').value = '';
        for (const k of Object.keys(SLIDERS)) setRange(k, null); drawChips(); draw(); refresh(true);
    }
    function sorter(key, dir) {
        // percentages run straight from one end to the other; N/A always last
        const pct = { join: [(f) => f.join.pct, (f) => f.join.ms], pctSort: [(f) => f.pctSort, (f) => f.onlineMs], privSort: [(f) => f.privSort, (f) => f.pv.total] }[key];
        if (pct) {
            const [val, data] = pct; // same %: most recorded time first, so solid scores sit above the ~ ones
            return (a, b) => { const x = val(a), y = val(b); return (x < 0) - (y < 0) || (x - y) * dir || data(b) - data(a) || a.name.localeCompare(b.name); };
        }
        return (a, b) => { const x = a[key], y = b[key]; return (typeof x === 'string' ? x.localeCompare(y) : (x > y) - (x < y)) * dir; };
    }
    function header(cols, key, dir, onSort, extra) {
        const head = document.createElement('div'); head.className = 'row head';
        if (extra) head.appendChild(extra);
        for (const [k, l] of cols) {
            const s = document.createElement('div');
            s.textContent = l + (key === k ? (dir < 0 ? ' ▼' : ' ▲') : '');
            if (k) s.onclick = () => onSort(k);
            head.appendChild(s);
        }
        return head;
    }
    function nameCell(f) {
        const d = document.createElement('div'); d.className = 'name';
        d.innerHTML = `<a title="Open profile"></a>${f.fav ? '<span class="star" title="Favorite">★</span>' : ''}`;
        const a = d.querySelector('a'); a.textContent = f.name; a.onclick = () => openUser(f.id);
        return d;
    }
    const FILTER_LABEL = { all: 'All', active: 'Green', 'join me': 'Blue', 'ask me': 'Orange', busy: 'Red', unknown: 'Unknown' };
    const STATUS_NAME = { active: 'Online', 'join me': 'Join Me', 'ask me': 'Ask Me', busy: 'Do Not Disturb', unknown: 'Not seen online yet' };
    function matchesFilter(f, s) { return s === 'all' || f.status === s; }
    // Month sliders ('off' = not online for, 'same' = status unchanged for):
    // null when off, else {min, max} in months; max 12 means "12+" (no upper limit)
    function monthRange(k) {
        if (!$(`#${k}On`).checked) return null;
        const a = +$(`#${k}Min`).value, b = +$(`#${k}Max`).value;
        return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    const inRange = (ms, r) => !r || (ms > r.min * MONTH && (r.max === 12 || ms <= (r.max + 1) * MONTH));
    const offlineRange = () => monthRange('off');
    const sameRange = () => monthRange('same');
    const MIN_DATA = 3600000; // under 1 hour online recorded: N/A instead of a %
    const LOW_DATA = 5 * 3600000; // under 5 hours: the % is shown, but greyed out
    // share of online time in the status picked in the list (All: their current status), 0-100, or null if unknown
    function shareOf(f, st = filter) {
        if (f.onlineMs < MIN_DATA) return null;
        return Math.round(((st === 'all' ? f.share[f.status] : f.share[st]) || 0) * 100);
    }
    function offlineText(r) {
        if (r.max === 12) return `${r.min === 12 ? '12' : r.min}+ months`;
        if (r.min === r.max) return `${r.min} month${r.min === 1 ? '' : 's'}`;
        return `${r.min}–${r.max} months`;
    }
    function setRange(k, min, max) { // null turns it off
        $(`#${k}On`).checked = min != null;
        if (min != null) { $(`#${k}Min`).value = min; $(`#${k}Max`).value = max; }
        syncSlider(k);
    }
    const setOffline = (min, max) => setRange('off', min, max);
    function syncSlider(k) {
        const on = $(`#${k}On`).checked, a = +$(`#${k}Min`).value, b = +$(`#${k}Max`).value;
        const c = SLIDERS[k], lo = Math.min(a, b), hi = Math.max(a, b), pc = (m) => ((m - c.lo) / (c.hi - c.lo)) * 100;
        $(`#${k}Fill`).style.left = `calc(8px + ${pc(lo) / 100} * (100% - 16px))`; // pc() is 0-100 along the track
        $(`#${k}Fill`).style.width = `calc(${(pc(hi) - pc(lo)) / 100} * (100% - 16px))`;
        $(`#${k}Row`).classList.toggle('off', !on);
        $(`#${k}Label`).textContent = (c.text || offlineText)({ min: lo, max: hi });
    }
    // Time together slider: null when off, else {min, max} in hours; max 100 means "100+" (no upper limit)
    const togetherRange = () => monthRange('together');
    // Availability slider: null when off or covering everything, else {min, max} in percent
    const joinRange = () => { const r = monthRange('join'); return r && (r.min > 0 || r.max < 100) ? r : null; };
    const joinText = (r) => (r.min === 0 && r.max === 100 ? 'Any' : r.min === r.max ? `${r.min}%` : `${r.min}–${r.max}%`);
    function togetherText(r) {
        if (r.max === 0) return 'Never met';
        if (r.max === 100) return r.min === 0 ? 'Any' : `${r.min}+ h`;
        if (r.min === 0) return `Up to ${r.max} h`;
        return r.min === r.max ? `${r.min} h` : `${r.min}–${r.max} h`;
    }
    // search + last-online + same-status filters (everything except the status button)
    function passesOther(f) {
        const q = $('#q').value.toLowerCase(), off = offlineRange(), same = sameRange(), jr = joinRange();
        return (!jr || (f.join.pct >= jr.min && f.join.pct <= jr.max && f.join.pct >= 0))
            && (!q || f.name.toLowerCase().includes(q))
            && inRange(f.seenMs, off)
            && inRange(f.sinceMs, same)
            && passesTogether(f);
    }
    function passesTogether(f) {
        const r = togetherRange();
        if (!r) return true;
        const h = f.togetherMs / 3600000;
        if (r.max === 0) return f.togetherMs === 0;
        return h >= r.min && (r.max === 100 || h <= r.max);
    }
    function reportMatches() {
        // solid numbers sort above low-data ones, and those above "?"
        for (const f of F) { f.pct = shareOf(f) ?? -1; f.pctSort = f.pct; }
        return F.filter((f) => matchesFilter(f, filter) && passesOther(f));
    }
    // protected rows: shown, but never ticked or unfriended
    // "went offline with it": they've been offline for most (75%+) of the time they've had this status,
    // so it only looks long because they never came back to change it
    const wentOffWith = (f) => !f.online && f.sinceMs > 0 && f.seenMs >= 0.75 * f.sinceMs;
    function protectReason(f) {
        if (!isAdvanced()) return ''; // Simple has no protection; the confirmation still warns about favorites
        if ($('#skipFav').checked && f.fav) return 'Favorite';
        if ($('#skipOnline').checked && f.online) return 'Online now';
        if ($('#skipStale').checked && wentOffWith(f)) return `Went offline with this status: ${LABEL[f.status] || f.status} for ${ago(f.sinceMs)}, offline for ${f.seenMs === Infinity ? 'all of it' : ago(f.seenMs)}`;
        return '';
    }
    const skipped = (f) => !!protectReason(f);
    // rows are always selectable in Report (protected rows excepted); nothing is ticked until you tick it
    const reportFiltered = () => true;
    function buildRow(f, selectable) {
        const r = document.createElement('div'); r.className = 'row';
        const c0 = document.createElement('div');
        if (selectable && skipped(f)) {
            c0.innerHTML = '<span class="muted">–</span>';
            c0.title = `Protected (${protectReason(f)}). Untick the option under Protection to allow selecting.`;
        } else if (selectable) {
            const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = selected.has(f.id);
            cb.onchange = () => { cb.checked ? selected.add(f.id) : selected.delete(f.id); updateCount(); };
            c0.appendChild(cb);
        }
        r.appendChild(c0);
        r.appendChild(nameCell(f));
        const details = isAdvanced();
        r.insertAdjacentHTML('beforeend', joinCell(f) + (details ? `${pctCell(f)}<div>${seenPhrase(f)}</div>` : '') + `${togetherCells(f)}${mutualCell(f)}`);
        if (!details) return r;
        // history bar with the private share: last column in wide windows, under the row in narrow ones
        const { t0, span, now } = tl;
        const segs = segments(f, t0, now);
        const bar = document.createElement('div'); bar.className = 'tl';
        bar.innerHTML = `<div class="hist"><div class="up"></div><div class="st"></div></div>${privText(f)}`;
        const hist = bar.firstChild;
        hist.firstChild.style.background = barVisible(f, segs, t0, span);
        hist.lastChild.style.background = barBackground(f, segs, t0, span, now);
        hist.onmousemove = (e) => showTip(e, f, segs, t0, span);
        hist.onmouseleave = () => { $('#tip').style.display = 'none'; };
        r.appendChild(bar);
        return r;
    }
    // Mutuals: exact when VRCX fetched their list; "Hidden" when they hide mutual friends on VRChat
    // (not the same as 0); otherwise only a minimum is known from your other friends' lists
    function mutualCell(f) {
        if (f.mutualsExact) return `<div>${f.mutuals}</div>`;
        const known = f.mutuals ? `At least ${f.mutuals} known from your other friends' lists.` : '';
        if (f.mutualsHidden) return `<div class="muted" title="They hide their mutual friends on VRChat, so the real number can't be fetched. ${known}">Hidden</div>`;
        return `<div class="muted" title="Not fetched by VRCX yet. ${known} Use Update mutual friends at the top to fetch it.">${f.mutuals ? '≥ ' + f.mutuals : '?'}</div>`;
    }
    // share of online time in the status picked in the list (All: their current status)
    function pctCell(f) {
        // the dot is the status they have set now; hover for how long they've had it
        const now = `${LABEL[f.status] || f.status}${f.status !== 'unknown' && f.sinceMs >= 0 ? ` for ${f.atLeast ? 'at least ' : ''}${ago(f.sinceMs)}` : ''}`;
        const dot = `<span class="dot" style="background:${COLORS[f.status] || UNKNOWN_BG}"></span> `;
        if (f.pct < 0) return `<div class="pcell muted" title="${esc(now)}. ${naTip(f.onlineMs)}">${dot}N/A</div>`;
        const low = f.onlineMs < LOW_DATA;
        return `<div class="pcell${f.pct && !low ? '' : ' muted'}" title="${esc(now)}. While online: ${esc(summary(f))} (from ${fmtTogether(f.onlineMs)} online)${low ? '. Low data: under 5 hours recorded, so this can still change a lot' : ''}">${dot}${low ? '~' : ''}${f.pct}%</div>`;
    }
    const naTip = (ms) => `Not enough data: ${ms < 60000 ? 'no' : fmtTogether(ms)} online time recorded. Shown from 1 hour.`;
    const naCell = (ms) => `<div class="muted" title="${naTip(ms)}">N/A</div>`;
    function joinCell(f) {
        const j = f.join;
        if (j.pct < 0) return naCell(j.ms);
        const p = j.parts, low = j.rank === 1;
        const tip = `Joinable for ${fmtTogether(p.blue + p.open)} of ${fmtTogether(j.ms)} online.\n`
            + `Joinable: Blue ${fmtTogether(p.blue)}, Green ${fmtTogether(p.open)}\nNot joinable: Green in private ${fmtTogether(p.hidden)}, Orange or Red ${fmtTogether(p.closed)}${low ? '\n' : ''}`
            + `${low ? 'Low data: under 5 hours, so this can still change a lot.' : ''}`;
        const c = j.pct >= 60 ? COLORS.active : j.pct >= 30 ? '#e8c234' : '#ff6b6b';
        return `<div class="jc${low ? ' low' : ''}" style="color:${c}" title="${esc(tip)}">${low ? '~' : ''}${j.pct}%</div>`;
    }
    // share of online time in private, at the end of the history bar
    function privText(f) {
        if (f.priv < 0) return `<span class="pn muted" title="${naTip(f.pv.total)}">N/A</span>`;
        const { total, openMs, openTotal } = f.pv, low = total < LOW_DATA;
        const tip = `In private for ${f.priv}% of ${fmtTogether(total)} online. `
            + (openTotal >= 60000 ? `While Green or Blue: ${Math.round((openMs / openTotal) * 100)}% of ${fmtTogether(openTotal)}. ` : 'No time on Green or Blue recorded. ')
            + 'VRChat always shows people on Orange or Red as private, wherever they are.'
            + (low ? ' Low data: under 5 hours recorded, so this can still change a lot.' : '');
        return `<span class="pn${low ? ' muted' : ''}" title="${esc(tip)}">${low ? '~' : ''}${f.priv}% private</span>`;
    }
    // the time range shared by every history bar
    let tl = { t0: 0, span: 1, now: 0 };
    function renderReport() {
        const now = loadedAt, t0 = start || now - 365 * DAY;
        tl = { t0, now, span: Math.max(now - t0, 3600000) };
        const rows = reportMatches().sort(sorter(sortKey, sortDir));
        const selectable = reportFiltered();
        const L = $('#list'); L.className = 'body' + ($('#showBars').checked ? '' : ' nobars') + (isAdvanced() ? '' : ' simple'); L.innerHTML = '';
        const details = isAdvanced();
        L.appendChild(header([['name', `Name · ${rows.length} shown`], ['join', 'Availability'], ...(!details ? [] : [['pctSort', filter === 'all' ? '% of time' : `% ${FILTER_LABEL[filter]}`], ['seenMs', 'Last online']]), ['togetherMs', 'Time together'], ['joins', 'Joins'], ['mutuals', 'Mutuals'], ...(details ? [['privSort', $('#showBars').checked ? 'History · private' : 'Private']] : [])],
            sortKey, sortDir, (k) => { sortDir = sortKey === k ? -sortDir : (k === 'name' ? 1 : -1); sortKey = k; renderReport(); },
            document.createElement('div')));
        if (details) L.lastChild.lastChild.classList.add('tlh');
        const frag = document.createDocumentFragment();
        for (const f of rows) frag.appendChild(buildRow(f, selectable));
        L.appendChild(frag);
        if (!rows.length) L.insertAdjacentHTML('beforeend', '<div class="msg">Nobody matches these filters.</div>');
        updateCount();
    }

    function filterText() {
        const parts = [];
        const jr = joinRange();
        if (jr) parts.push(`availability ${joinText(jr)}`);
        const off = offlineRange(), same = sameRange(), q = $('#q').value.trim();
        if (filter !== 'all') parts.push(`status ${FILTER_LABEL[filter] || filter}`);
        if (same) parts.push(`same status for ${offlineText(same)}`);
        const tg = togetherRange();
        if (tg) parts.push(tg.max === 0 ? 'never met' : `time together ${togetherText(tg)}`);
        if (off) parts.push(`not online for ${offlineText(off)}`);
        if (q) parts.push(`matching "${q}"`);
        return parts.join(' AND ') || 'no filters (everyone shown)';
    }
    // rows the selection bar acts on: whatever the current tab shows (null = no filter yet)
    function currentRows() {
        if (tab !== 'report' || !reportFiltered()) return null;
        return reportMatches().filter((f) => !skipped(f));
    }
    function chosen() { return (currentRows() || []).filter((f) => selected.has(f.id)); }
    function updateCount() {
        const m = currentRows(), n = chosen().length;
        $('#cCount').textContent = m ? `${n} of ${m.length} selected` : '';
        $('[data-act=unfriend]').disabled = !n || running;
        $('[data-act=unfriend]').textContent = n ? `Unfriend ${n} selected...` : 'Unfriend selected...';
    }

    // ---------- 4-step confirmation ----------
    function modal(html) { $('#box').innerHTML = html; $('#modal').classList.add('open'); }
    function closeModal() { $('#modal').classList.remove('open'); }
    function stepBox(step, title, body, { input, yes = 'Continue', danger = false, total = 4 } = {}) {
        return new Promise((resolve) => {
            modal(`<div class="steps">${Array.from({ length: total }, (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('')}</div>
                <div class="muted" style="font-size:12px">Confirmation ${step} of ${total}</div><h3>${title}</h3>${body}
                ${input ? `<input type="text" id="cIn" autocomplete="off" placeholder="${esc(input)}">` : ''}
                <div class="actions"><button class="btn" id="no">Cancel</button><button class="btn ${danger ? 'danger' : ''}" id="yes">${yes}</button></div>`);
            const yesB = $('#yes'), inp = $('#cIn');
            if (inp) { yesB.disabled = true; inp.oninput = () => { yesB.disabled = inp.value.trim() !== input; }; inp.focus(); }
            $('#no').onclick = () => { closeModal(); resolve(false); };
            yesB.onclick = () => { closeModal(); resolve(true); };
        });
    }
    const SMALL_RUN = 10; // below this many people, the short 2-step confirmation is used
    async function confirmAndRun() {
        const list = chosen();
        const n = list.length;
        if (!n || running) return;
        if (!window.webApiService?.execute) {
            modal(`<h3>Can't unfriend from here</h3><p>This VRCX version doesn't expose its request service to custom scripts, so unfriending isn't available. The report still works.</p><div class="actions"><button class="btn" id="no">OK</button></div>`);
            $('#no').onclick = closeModal; return;
        }
        const names = list.map((f) => esc(f.name)).join('<br>');
        const favs = list.filter((f) => f.fav).length;
        const recent = list.filter((f) => f.seenMs < 30 * DAY).length;
        // fewer than 10 people: 2 steps (check the list, then the final step); otherwise 4
        const small = n < SMALL_RUN, total = small ? 2 : 4;
        const warnings = (favs ? `<p class="warn">${favs} of them are favorites.</p>` : '') +
            (recent ? `<p class="warn">${recent} of them were online in the last 30 days.</p>` : '');
        const undoNote = `<p>VRChat has no "undo" for unfriending. To get anyone back you'd have to send them a new friend request and they'd have to accept it.</p>`;
        if (small) {
            if (!await stepBox(1, `Unfriend ${n} ${n === 1 ? 'person' : 'people'}?`, `<p>Filter: <b>${esc(filterText())}</b>. Nothing has been changed yet.</p>
                <p>These are the people who will be unfriended:</p><div class="names">${names}</div>` + warnings, { yes: 'These are right', total })) return;
        } else {
            if (!await stepBox(1, `Unfriend ${n} people?`,
                `<p>Filter: <b>${esc(filterText())}</b>.</p><p>Nothing has been changed yet.</p>`)) return;
            if (!await stepBox(2, 'Check the list', `<p>These are the people who will be unfriended:</p><div class="names">${names}</div>` + warnings, { yes: 'These are right' })) return;
            if (!await stepBox(3, 'This can\'t be undone', undoNote + `
                <p>VRCX's Friend Log will still record who was removed.</p>`, { yes: 'I understand' })) return;
        }
        let speed = 'normal';
        try { if (SPEEDS[localStorage.getItem('orangeReport.speed')]) speed = localStorage.getItem('orangeReport.speed'); } catch (e) { /* ignore */ }
        const eta = (k) => { const sec = n * (SPEEDS[k].ms + 400) / 1000; return sec < 90 ? `about ${Math.ceil(sec)} seconds` : `about ${Math.ceil(sec / 60)} minutes`; };
        // last step: pick a speed and type the number of people to start
        const final = stepBox(total, 'Final confirmation', (small ? undoNote : '') + `<p>Speed:</p><select id="speed" style="width:100%">${Object.entries(SPEEDS)
            .map(([k, v]) => `<option value="${k}" ${k === speed ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
            <p class="muted" id="eta"></p>
            <p>If VRChat says it's going too fast, the run pauses and slows down on its own. You can stop it at any time.</p>
            <p>Type <b>${n}</b> (the number of people) to start.</p>`, { input: String(n), yes: `Unfriend ${n}`, danger: true, total });
        const setEta = () => { $('#eta').textContent = `${n} ${n === 1 ? 'person' : 'people'}: ${eta(speed)}.`; };
        $('#speed').onchange = () => { speed = $('#speed').value; setEta(); try { localStorage.setItem('orangeReport.speed', speed); } catch (e) { /* ignore */ } };
        setEta();
        if (!await final) return;
        await runUnfriend(list, TEST_DELAY ?? SPEEDS[speed].ms);
    }

    async function unfriendOne(id) {
        const res = await window.webApiService.execute({
            url: `${API}/auth/user/friends/${encodeURIComponent(id)}`, method: 'DELETE',
            headers: { 'Content-Type': 'application/json;charset=utf-8' }, body: '{}',
        });
        return res.status;
    }
    // VRCX only notices an unfriend made outside its own buttons when it next reloads the whole
    // friend list (usually a restart). Until then its Friend Log still lists them as friends, so
    // they'd stay in Report and be missing from Removed. Record it now, the same way VRCX does:
    // an 'Unfriend' row in the friend log history, removed from the current friend log and the
    // live friend list. Skipped if VRCX already logged it.
    let prefix = null;
    async function recordUnfriend(f) {
        try {
            prefix ||= await pickPrefix();
            const st = findStore((s) => s.friends instanceof Map && s.friendLog instanceof Map);
            const fl = st?.friendLog;
            if (fl && !fl.has(f.id)) return; // VRCX already handled it
            const entry = { created_at: new Date().toJSON(), type: 'Unfriend', userId: f.id, displayName: fl?.get(f.id)?.displayName || f.name };
            const run = (q, args) => (window.sqliteService?.executeNonQuery ? sqliteService.executeNonQuery(q, args) : SQLite.ExecuteNonQuery(q, args));
            await run(`INSERT OR IGNORE INTO "${prefix}_friend_log_history" (created_at, type, user_id, display_name) VALUES (@created_at, @type, @user_id, @display_name)`,
                { '@created_at': entry.created_at, '@type': entry.type, '@user_id': entry.userId, '@display_name': entry.displayName });
            await run(`DELETE FROM "${prefix}_friend_log_current" WHERE user_id = @user_id`, { '@user_id': f.id });
            fl?.delete(f.id);
            try { st.friendLogTable?.data?.push(entry); } catch (e) { /* ignore */ }
            try { st.deleteFriend?.(f.id); } catch (e) { /* ignore */ }
        } catch (e) { console.warn('[orange-report] could not record unfriend in VRCX', f.id, e); }
    }
    async function runUnfriend(list, delay) {
        running = true; updateCount();
        let stop = false, done = 0, failed = 0;
        const removed = [];
        // progress goes to a small bar at the top of the window. The panel stays open (close it any
        // time to use VRCX; the run keeps going), and removed people drop out of the list as it goes.
        $('#plog').innerHTML = ''; $('#plog').hidden = true; $('#pg').style.width = '0';
        $('#stopB').disabled = false; $('#stopB').textContent = 'Stop'; $('#stopB').className = 'btn danger';
        $('#runbar').classList.add('show');
        const dropRow = (id) => { F = F.filter((x) => x.id !== id); selected.delete(id); if (overlay.classList.contains('open')) { drawChips(); draw(); } };
        $('#logB').onclick = () => { $('#plog').hidden = !$('#plog').hidden; };
        $('#openB').onclick = () => show();
        $('#stopB').onclick = () => { stop = true; $('#stopB').disabled = true; $('#stopB').textContent = 'Stopping...'; };
        const log = (t) => { $('#plog').insertAdjacentHTML('afterbegin', `<div>${esc(t)}</div>`); };
        for (let i = 0; i < list.length && !stop; i++) {
            const f = list[i];
            $('#pt').textContent = `Unfriending ${i + 1} of ${list.length}: ${f.name}`;
            let status;
            for (let attempt = 1; attempt <= 4 && !stop; attempt++) {
                try { status = await unfriendOne(f.id); } catch (e) { status = String(e?.message || e); }
                if (status !== 429) break;
                // VRChat says too many requests: wait, then keep going slower
                const wait = 30000 * attempt;
                delay = Math.max(delay * 2, 2000);
                log(`VRChat asked to slow down. Waiting ${wait / 1000} s, then 1 every ${delay / 1000} s.`);
                for (let t = wait; t > 0 && !stop; t -= 1000) { $('#pt').textContent = `Paused by VRChat rate limit: resuming in ${t / 1000} s`; await sleep(1000); }
            }
            if (stop && status === 429) break;
            if (status === 200) { done++; removed.push({ id: f.id, name: f.name, at: new Date().toISOString() }); await recordUnfriend(f); dropRow(f.id); log(`Removed ${f.name}`); console.log(`[orange-report] Unfriended ${f.name} (${f.id})`); }
            else if (status === 404) { await recordUnfriend(f); dropRow(f.id); log(`${f.name}: already not a friend`); }
            else { failed++; log(`${f.name}: failed (${status})`); if (status === 401) { stop = true; log('Not logged in - stopped.'); } }
            $('#pg').style.width = `${((i + 1) / list.length) * 100}%`;
            if (i < list.length - 1 && !stop && delay) await sleep(delay + Math.random() * delay * 0.25);
        }
        try {
            const hist = JSON.parse(localStorage.getItem('orangeReport.removed') || '[]');
            localStorage.setItem('orangeReport.removed', JSON.stringify(hist.concat(removed)));
        } catch (e) { /* ignore */ }
        running = false;
        const gone = new Set(removed.map((r) => r.id));
        F = F.filter((f) => !gone.has(f.id));
        $('#pt').textContent = `${stop ? 'Stopped' : 'Finished'}: ${done} removed${failed ? `, ${failed} failed` : ''}.`;
        $('#stopB').disabled = false; $('#stopB').textContent = 'Close'; $('#stopB').className = 'btn';
        $('#stopB').onclick = () => { $('#runbar').classList.remove('show'); };
        drawChips(); draw(); refresh(true);
    }

    // ---------- tutorial: highlight one part of the panel at a time ----------
    const fsecOf = (sel) => () => $(sel)?.closest('.fsec');
    // only: 'simple' or 'advanced' = shown in that mode's tour, none = both
    const TOUR_ALL = [
        { el: () => $('.tabs'), title: 'Welcome',
            text: '<p>This tour covers the mode you\'re in. Press <b>Next</b> or → to go on, <b>Back</b> or ← to go back, and <b>Esc</b> to end it.</p>' },
        { el: () => $('#modeRow'), title: 'Two modes',
            text: '<p><b>Simple</b> shows one number per friend, their <b>Availability</b>, with a search and one filter.</p><p><b>Advanced</b> adds more filters, more columns and protection. Switch any time, then run the tour again.</p>' },
        { el: () => $('#q'), title: 'Search',
            text: '<p>Type part of a name to narrow the list. It works together with the other filters.</p>' },
        { el: () => $('#joinRow'), title: 'Availability filter',
            text: '<p>Tick the box, then drag the two handles. Try <b>0–10%</b> to find friends you can almost never join.</p><p>Friends marked <b>N/A</b> are left out while it\'s on.</p>' },
        { only: 'simple', el: () => $('#explain'), title: 'What it means',
            text: '<p>Availability is how often you can join someone while they\'re online.</p><p><b>Blue</b>, or <b>Green</b> somewhere you can see, counts as joinable. <b>Orange</b>, <b>Red</b>, or <b>Green in private</b> doesn\'t.</p>' },
        { only: 'advanced', el: fsecOf('#chips'), title: 'Status',
            text: '<p>Click a colour to see only friends with that status. The number is how many there are.</p><p>It\'s the last status they set, even if they\'re offline now.</p>' },
        { only: 'advanced', el: () => $('#sameRow'), title: 'Status unchanged for',
            text: '<p>Tick the box, then drag the handles to find friends who have kept the same status for that many months.</p>' },
        { only: 'advanced', el: () => $('#offRow'), title: 'Not online for',
            text: '<p>Tick the box, then drag the handles to find friends who haven\'t been online for that many months.</p><p>Availability ignores offline time, so use this to find inactive friends.</p>' },
        { only: 'advanced', el: () => $('#togetherRow'), title: 'Time together',
            text: '<p>Tick the box, then pick how many hours you\'ve spent in the same instance. Both handles at <b>0</b> means you never met.</p>' },
        { only: 'advanced', el: () => $('#skipRow'), title: 'Protection',
            text: '<p>These options stop you from ticking favorites, anyone online now, and friends who went offline with the status they still have.</p><p>Turn the last one off when you\'re removing friends who have been away for months.</p>' },
        { only: 'advanced', el: () => $('#viewRow'), title: 'History bars',
            text: '<p>Turn the history bars on or off. The colour is their status. <b>Tall</b> means you could see where they were, <b>low</b> means private, and <b>grey</b> means offline.</p>' },
        { el: () => $('#pills'), title: 'Active filters',
            text: '<p>Filters that are on show up here. Click <b>×</b> to remove one.</p>' },
        { el: () => $('#list .row.head'), title: 'Availability column',
            text: '<p>All online time counts the same, so half joinable is <b>50%</b>. It updates every hour.</p><p><b>N/A</b> means under 1 hour recorded, and <b>~</b> means under 5 hours. Click any header to sort, and click again to reverse.</p>' },
        { only: 'advanced', el: () => $('#list .row.head'), title: 'More columns',
            text: '<p><b>% of time</b>: the dot is their status now, and the number is how much of their online time they spend in it.</p><p><b>History · private</b>: their status over time. Orange and Red always look private, because VRChat hides where they are.</p>' },
        { only: 'simple', el: () => checkboxColumn(), title: 'Tick who to remove',
            text: '<p>Nothing is ticked at the start. Tick the box next to each friend you want to remove.</p><p>Simple has no protection, so look out for favorites, marked with a ★.</p>' },
        { only: 'advanced', el: () => checkboxColumn(), title: 'Tick who to remove',
            text: '<p>Nothing is ticked at the start. Tick the box next to each friend you want to remove.</p><p>A dash means they\'re protected. Hover it to see why.</p>' },
        { only: 'simple', el: () => $('#cBar'), title: 'Select all',
            text: '<p>This ticks everyone in the list, including favorites and people who are online. The confirmation warns you about favorites and anyone online in the last 30 days.</p>' },
        { only: 'advanced', el: () => $('#cBar'), title: 'Select all',
            text: '<p>This ticks everyone in the list except protected friends. The number on the left shows how many are ticked.</p>' },
        { el: () => $('[data-act=unfriend]'), title: 'Unfriend',
            text: '<p>You confirm first: 2 steps for fewer than 10 people, 4 for 10 or more. Then you type the number of people to start.</p><p><b>This can\'t be undone.</b> You can only send a new friend request. It runs in a bar at the top while you keep using VRCX.</p>' },
        { el: () => root.querySelector('[data-act=mutuals]'), title: 'Mutual friends',
            text: '<p>Fills in the <b>Mutuals</b> column. Fetch only the missing friends, or update everyone.</p>' },
        { el: () => root.querySelector('.tab[data-tab=removed]'), title: 'Removed',
            text: '<p>Everyone who is no longer your friend, with a <b>Send friend request</b> button if you change your mind.</p><p>That\'s it. Click <b>Tutorial</b> to see this again.</p>' },
    ];
    function checkboxColumn() {
        const cells = [...root.querySelectorAll('#list > .row:not(.head)')].slice(0, 8).map((r) => r.firstElementChild);
        if (!cells.length) return null;
        return {
            getClientRects: () => [1],
            scrollIntoView: () => { $('#list').scrollTop = 0; },
            getBoundingClientRect: () => {
                const rs = cells.map((c) => c.getBoundingClientRect());
                const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top));
                const w = Math.max(...rs.map((r) => r.right)) - l, h = Math.max(...rs.map((r) => r.bottom)) - t;
                return { left: l - 4, top: t, right: l + w + 4, bottom: t + h, width: w + 8, height: h };
            },
        };
    }
    let tourAt = -1, TOUR = TOUR_ALL;
    function startTour() {
        if (running) return;
        closeModal();
        if (tab !== 'report') setTab('report');
        TOUR = TOUR_ALL.filter((x) => !x.only || x.only === $('#mode').value);
        $('#tourBlock').style.display = 'block'; // clicks go to the tour, not the panel underneath
        tourGo(0);
    }
    function endTour() {
        tourAt = -1;
        for (const id of ['#tourBlock', '#tourHole', '#tourCard']) $(id).style.display = 'none';
    }
    function tourGo(i) {
        if (i < 0) return;
        if (i >= TOUR.length) { endTour(); return; }
        tourAt = i;
        const st = TOUR[i], el = st.el();
        $('#tStep').textContent = `Step ${i + 1} of ${TOUR.length}`;
        $('#tTitle').textContent = st.title;
        $('#tText').innerHTML = st.text;
        $('#tDots').innerHTML = TOUR.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('');
        $('#tBack').disabled = i === 0;
        $('#tNext').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
        el?.scrollIntoView({ block: 'nearest' });
        placeTour(el);
    }
    function placeTour(el) {
        const hole = $('#tourHole'), card = $('#tourCard');
        card.style.display = 'block';
        const vw = window.innerWidth, vh = window.innerHeight, cw = card.offsetWidth, ch = card.offsetHeight, pad = 6, gap = 14;
        if (!el || !el.getClientRects().length) { // nothing to point at: centre the card
            hole.style.display = 'none';
            card.style.left = `${(vw - cw) / 2}px`; card.style.top = `${(vh - ch) / 2}px`; return;
        }
        const r = el.getBoundingClientRect();
        const box = { l: Math.max(r.left - pad, 4), t: Math.max(r.top - pad, 4), r: Math.min(r.right + pad, vw - 4), b: Math.min(r.bottom + pad, vh - 4) };
        Object.assign(hole.style, { display: 'block', left: `${box.l}px`, top: `${box.t}px`, width: `${box.r - box.l}px`, height: `${box.b - box.t}px` });
        // right of it, else below, else above, else left; always kept on screen
        let x, y;
        if (box.r + gap + cw < vw) { x = box.r + gap; y = box.t; }
        else if (box.b + gap + ch < vh) { x = box.l; y = box.b + gap; }
        else if (box.t - gap - ch > 0) { x = box.l; y = box.t - gap - ch; }
        else { x = box.l - gap - cw; y = box.t; }
        card.style.left = `${Math.min(Math.max(x, 8), vw - cw - 8)}px`;
        card.style.top = `${Math.min(Math.max(y, 8), vh - ch - 8)}px`;
    }
    $('#tNext').onclick = () => tourGo(tourAt + 1);
    $('#tBack').onclick = () => tourGo(tourAt - 1);
    $('#tSkip').onclick = endTour;
    window.addEventListener('resize', () => { if (tourAt >= 0) placeTour(TOUR[tourAt].el()); });

    // ---------- mutual friends: fetch / update through VRCX's own mutual graph store ----------
    let mutualAt = null, mutRun = null; // mutRun = { kind: 'all' | 'missing', done, total, stop }
    const mutStore = () => findStore((s) => typeof s.fetchMutualGraph === 'function');
    const missingMutuals = () => F.filter((f) => !f.mutualsExact && !f.mutualsHidden);
    function drawMutB() {
        const b = root.querySelector('[data-act=mutuals]');
        if (!mutRun) { b.className = 'btn mutB'; b.textContent = 'Update mutual friends'; return; }
        const pc = mutRun.total ? Math.min(100, (mutRun.done / mutRun.total) * 100) : 0;
        b.className = 'btn mutB busy';
        b.innerHTML = `${mutRun.kind === 'all' ? 'Updating' : 'Fetching'} mutuals ${mutRun.done} / ${mutRun.total}<span class="mprog"><i style="width:${pc}%"></i></span> · Stop`;
    }
    function mutualsMenu() {
        if (mutRun) { // running: the button stops it
            if (mutRun.kind === 'all') {
                modal(`<h3>Stop updating mutual friends?</h3><p>VRCX only saves a full update when it finishes, so stopping now keeps the previous data.</p>
                    <div class="actions"><button class="btn" id="no">Keep going</button><button class="btn danger" id="yes">Stop</button></div>`);
            } else {
                modal(`<h3>Stop fetching?</h3><p>Everyone fetched so far is already saved.</p>
                    <div class="actions"><button class="btn" id="no">Keep going</button><button class="btn danger" id="yes">Stop</button></div>`);
            }
            $('#no').onclick = closeModal;
            $('#yes').onclick = () => { closeModal(); mutRun && mutRun.stop(); };
            return;
        }
        const st = mutStore();
        if (!st) {
            modal(`<h3>Can't fetch mutual friends here</h3><p>This VRCX version doesn't expose its mutual friends fetch to scripts. Use <b>Charts → Mutual Friends</b> in VRCX instead, then press <b>Refresh</b>.</p><div class="actions"><button class="btn" id="no">OK</button></div>`);
            $('#no').onclick = closeModal; return;
        }
        const miss = missingMutuals().length, hid = F.filter((f) => f.mutualsHidden).length, all = liveFriends()?.size || F.length;
        const mins = (n) => { const m = Math.ceil(n / 5 / 60 * 1.3); return m <= 1 ? 'About a minute' : `About ${m} minutes`; };
        modal(`<h3>Update mutual friends</h3>
            <p>Asks VRChat who each friend's mutual friends are, using VRCX's own fetch (the same as <b>Charts → Mutual Friends</b>, at most 5 requests a second). You can keep using VRCX while it runs.</p>
            <p class="muted">Right now: ${F.filter((f) => f.mutualsExact).length} of ${F.length} fetched${hid ? `, ${hid} hide theirs` : ''}${mutualAt ? `, last updated ${fmtDate(mutualAt)}` : ''}.</p>
            <div class="mchoice">
              <button class="btn mutB" id="mMiss" ${miss ? '' : 'disabled'}>Fetch missing only (${miss})<small>${miss ? `Only friends who haven't been fetched yet. ${mins(miss)}. Each one is saved as soon as it's fetched.` : 'Everyone has been fetched already.'}</small></button>
              <button class="btn" id="mAll">Update everyone (${all})<small>Refetches all friends, so counts are up to date. ${mins(all)}. Saved when it finishes; stopping keeps the old data.</small></button>
            </div>
            <div class="actions"><button class="btn" id="no">Cancel</button></div>`);
        $('#no').onclick = closeModal;
        $('#mMiss').onclick = () => { closeModal(); fetchMissingMutuals(); };
        $('#mAll').onclick = () => { closeModal(); fetchAllMutuals(); };
    }
    async function fetchAllMutuals() {
        const st = mutStore(); if (!st || mutRun) return;
        const total = liveFriends()?.size || F.length;
        mutRun = { kind: 'all', done: 0, total, stop: () => { try { st.requestMutualGraphCancel?.(); } catch (e) { /* ignore */ } } };
        drawMutB();
        const tick = setInterval(() => { if (mutRun) { mutRun.done = st.mutualGraphFetchState?.processedFriends || 0; drawMutB(); } }, 500);
        let result = null;
        try { result = await st.fetchMutualGraph(); } catch (e) { console.error('[orange-report] mutual fetch', e); }
        clearInterval(tick);
        mutRun = null; drawMutB();
        if (!result) {
            modal(`<h3>Mutual friends not updated</h3><p>The update was stopped, or VRCX couldn't start it. If you hide your own mutual friends on VRChat, VRCX can't fetch anyone's.</p><div class="actions"><button class="btn" id="no">OK</button></div>`);
            $('#no').onclick = closeModal;
        }
        refresh(true);
    }
    async function fetchMissingMutuals() {
        const st = mutStore(); if (!st || mutRun) return;
        if (typeof st.fetchSingleFriendMutuals !== 'function') { fetchAllMutuals(); return; }
        const list = missingMutuals();
        let stop = false, failed = 0, hidden = 0;
        mutRun = { kind: 'missing', done: 0, total: list.length, stop: () => { stop = true; } };
        drawMutB();
        for (const f of list) {
            if (stop) break;
            try {
                const r = await st.fetchSingleFriendMutuals(f.id);
                if (r?.optedOut) hidden++; else if (!r?.success) failed++;
            } catch (e) { failed++; }
            mutRun.done++; drawMutB();
            await sleep(250); // stay well under VRChat's limits
        }
        const done = mutRun.done;
        mutRun = null; drawMutB();
        if (failed && failed === done) {
            modal(`<h3>Couldn't fetch mutual friends</h3><p>VRChat didn't return any. If you hide your own mutual friends on VRChat, VRCX can't fetch anyone's.</p><div class="actions"><button class="btn" id="no">OK</button></div>`);
            $('#no').onclick = closeModal;
        }
        console.log(`[orange-report] mutuals fetched for ${done - failed - hidden}, hidden ${hidden}, failed ${failed}`);
        refresh(true);
    }

    // ---------- wiring ----------
    $('.fab').onclick = show;
    overlay.onclick = (e) => { if (e.target === overlay) hide(); };
    root.querySelector('[data-act=close]').onclick = hide;
    root.querySelector('[data-act=refresh]').onclick = () => refresh();
    root.querySelector('[data-act=mutuals]').onclick = mutualsMenu;
    root.querySelector('[data-act=unfriend]').onclick = confirmAndRun;
    root.querySelector('[data-act=reset]').onclick = resetFilters;
    root.querySelectorAll('.seg').forEach((g) => g.querySelectorAll('button').forEach((b) => (b.onclick = () => setSeg(g.dataset.for, b.dataset.v))));
    root.querySelector('[data-act=selall]').onclick = () => { (currentRows() || []).forEach((f) => selected.add(f.id)); draw(); };
    root.querySelector('[data-act=selnone]').onclick = () => { (currentRows() || []).forEach((f) => selected.delete(f.id)); draw(); };
    root.querySelectorAll('.tab[data-tab]').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
    root.querySelector('[data-act=tour]').onclick = () => startTour();
    $('#q').oninput = () => { drawChips(); draw(); };
    $('#rq').oninput = () => renderRemoved();
    $('#rWhen').onchange = () => { syncSegs(); renderRemoved(); };
    $('#rMine').onchange = () => renderRemoved();
    for (const k of Object.keys(SLIDERS)) {
        for (const id of [`#${k}Min`, `#${k}Max`]) {
            $(id).oninput = () => { $(`#${k}On`).checked = true; syncSlider(k); drawChips(); draw(); };
            $(id).onchange = () => refresh(true);
        }
        $(`#${k}On`).onchange = () => { syncSlider(k); drawChips(); draw(); refresh(true); };
        syncSlider(k);
    }
    ['#skipFav', '#skipOnline', '#skipStale'].forEach((s) => ($(s).onchange = () => renderReport()));
    // history bars on/off, remembered
    try { $('#showBars').checked = localStorage.getItem('orangeReport.bars') !== '0'; } catch (e) { /* ignore */ }
    const applyBars = () => { if (loaded && tab === 'report') renderReport(); };
    // Simple (availability only) or Advanced (every filter and column), remembered
    try { if (localStorage.getItem('orangeReport.details') === '1') $('#mode').value = 'advanced'; } catch (e) { /* ignore */ }
    const applyMode = () => { $('#filters').classList.toggle('simple', !isAdvanced()); syncSegs(); };
    $('#mode').onchange = () => {
        applyMode();
        try { localStorage.setItem('orangeReport.details', isAdvanced() ? '1' : '0'); } catch (e) { /* ignore */ }
        if (!isAdvanced()) { // don't leave filters on that can't be seen
            filter = 'all';
            for (const k of ['same', 'off', 'together']) setRange(k, null);
            if (['pctSort', 'privSort', 'seenMs'].includes(sortKey)) { sortKey = 'join'; sortDir = -1; }
        }
        selected.clear(); drawChips(); draw();
    };
    applyMode();
    $('#showBars').onchange = () => { applyBars(); try { localStorage.setItem('orangeReport.bars', $('#showBars').checked ? '1' : '0'); } catch (e) { /* ignore */ } };
    applyBars();
    state.key = (e) => {
        if (tourAt >= 0 && overlay.classList.contains('open')) {
            if (e.key === 'Escape') { e.preventDefault(); endTour(); return; }
            if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); tourGo(tourAt + 1); return; }
            if (e.key === 'ArrowLeft') { e.preventDefault(); tourGo(tourAt - 1); return; }
        }
        if (e.ctrlKey && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); overlay.classList.contains('open') ? hide() : show(); }
        else if (e.key === 'Escape' && overlay.classList.contains('open') && !$('#modal').classList.contains('open')) hide();
    };
    document.addEventListener('keydown', state.key);
    // VRCX's UI library traps focus and listens to keys on the whole document. It can't see inside our
    // shadow DOM, so it treats clicks/typing in our search box as "outside" and pulls focus back.
    // Catch our panel's focus and key events at the very top (window, capture phase) before any VRCX
    // listener runs, and hide them from VRCX. Typing itself still works: that's the browser's default action.
    const fromPanel = (e) => e.composedPath().includes(host) || e.relatedTarget === host;
    state.guard = (e) => {
        if (!fromPanel(e)) return;
        if (e.type === 'keydown') state.key(e);
        e.stopImmediatePropagation();
    };
    state.guardTypes = ['keydown', 'keyup', 'keypress', 'focusin', 'focusout'];
    for (const type of state.guardTypes) window.addEventListener(type, state.guard, true);

    // ======================= status log =======================
    clearInterval(window.__orangeReportTimer);
    window.__orangeReportTimer = setInterval(sampleLive, 60000);
    sampleLive();

    // ======================= sidebar entry =======================
    // Copies VRCX's own "Tools" sidebar item (so it matches the theme) and puts it right below.
    function injectNav() {
        if (document.querySelector('[data-orange-nav]')) return true;
        const icon = document.querySelector('[data-sidebar="menu-item"] i.ri-tools-line');
        const item = icon?.closest('[data-sidebar="menu-item"]');
        if (!item) return false;
        const clone = item.cloneNode(true); // cloneNode doesn't copy VRCX's click handlers
        clone.setAttribute('data-orange-nav', '');
        clone.querySelectorAll('[data-active]').forEach((e) => e.setAttribute('data-active', 'false'));
        clone.querySelectorAll('[aria-current]').forEach((e) => e.removeAttribute('aria-current'));
        clone.querySelectorAll('a[href]').forEach((e) => e.removeAttribute('href'));
        const ic = clone.querySelector('i.ri-tools-line');
        ic.classList.replace('ri-tools-line', 'ri-user-search-line');
        // replace the label text (whatever language VRCX is in)
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        let node, labelled = false;
        while ((node = walker.nextNode())) {
            if (node.nodeValue.trim()) { node.nodeValue = labelled ? '' : 'Status Report'; labelled = true; }
        }
        clone.querySelectorAll('[title]').forEach((e) => e.setAttribute('title', 'Status Report'));
        clone.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); show(); }, true);
        item.after(clone);
        return true;
    }
    function syncNav() { $('.fab').classList.toggle('show', !injectNav()); }
    let pending = false;
    state.observer = new MutationObserver(() => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; syncNav(); });
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
    syncNav();
})();
