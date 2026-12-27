# VRCX Status Report

A friends-list cleanup tool that runs **inside [VRCX](https://github.com/vrcx-team/VRCX)**.

Find friends who have sat on **Orange (Ask Me)** or **Red (Do Not Disturb)** for months, or who haven't been online in a long time, and remove them in bulk, with protections against removing the wrong people and a record of everyone removed.

> [!CAUTION]
> **All data comes strictly from VRCX.** Status durations, last-online times, time together, joins, mutuals and the removed list are all read from VRCX's own local records. VRCX only records what it sees while it is running and logged in, so if your VRCX history is short, has gaps, or was reset, these numbers can be inaccurate (for example, someone may have been on a status longer than shown, or been online while VRCX was closed). Check people before removing them. Unfriending is permanent. **Use this tool at your own risk.**

![Status Report panel inside VRCX](docs/screenshots/report.png)

> **Not affiliated with VRChat or the VRCX team.** This is a community script that uses VRCX's custom-script support. Unfriending is permanent; read [Safety](#safety) before unfriending anyone.

---

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Status colours](#status-colours)
- [Safety](#safety)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)
- [Standalone scripts](#standalone-scripts)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Features

The panel has two tabs, plus a **Tutorial** button that walks you through every part of the panel one highlight at a time:

| Tab | What it does |
|---|---|
| **Report** | Lists every friend so you can find, tick and unfriend people. It has two modes: **Simple** shows one **availability** % per friend with a filter for it, and **Advanced** adds every other filter and column (status, how long it has stayed the same, last online, time together, private time and a status history bar). |
| **Removed** | Everyone who is no longer your friend, taken from VRCX's Friend Log, with a **Send friend request** button to undo a removal. |

Also:

- **Built into VRCX:** opens from a **Status Report** entry in VRCX's left sidebar (below **Tools**) or with **Ctrl+Shift+O**. It matches VRCX's look and works in any VRCX language.
- **Filters by the status people have set:** Blue, Green, Orange or Red, whether they're online or offline. VRChat keeps a status set while someone is offline.
- **Nothing is selected until you tick it.** In Advanced, favorites and anyone online right now can't be ticked unless you turn that off.
- **4-step confirmation** before any unfriending, ending with typing the number of people, with a speed choice and automatic slow-down if VRChat asks for it.
- **Always current:** data reloads when you open the panel or change a filter.
- **Time together and joins** for every friend, from VRCX's game log: the same numbers VRCX shows on a profile.

## Screenshots

These screenshots use made-up sample friends and a fake VRChat connection, so they show no real people and nobody was unfriended.

| **Simple: filter by availability** | **Ticking people to remove** |
|---|---|
| ![Simple mode with the availability filter set to 0-20%](docs/screenshots/filter.png) | ![Ticking the people to remove](docs/screenshots/selecting.png) |
| **Advanced: every column and the history bar** | **Advanced: Orange, same status for 3–6 months** |
| ![Advanced mode with % of time, last online and the history bar](docs/screenshots/advanced.png) | ![Advanced filters in the sidebar, active filters as pills](docs/screenshots/advanced-filter.png) |
| **Confirmation: summary** | **Confirmation: check the list** |
| ![First confirmation step](docs/screenshots/confirm-step1.png) | ![Second confirmation step listing who will be removed](docs/screenshots/confirm-step2.png) |
| **Unfriending runs in a bar at the top; the panel stays usable** | **Update mutual friends** |
| ![Progress bar at the top while unfriending](docs/screenshots/unfriending.png) | ![Choosing between fetching missing friends and updating everyone](docs/screenshots/mutuals.png) |
| **Tutorial: a click-through tour of the mode you're in** | **Removed** |
| ![Tutorial highlighting the availability filter](docs/screenshots/tutorial.png) | ![Everyone removed, with Send friend request](docs/screenshots/removed.png) |

## Quick start

To remove people you can **almost never join**, in **Simple** mode:

1. Open **Status Report** in the VRCX sidebar and tick the **Availability** box.
2. Drag the two handles to a low range, such as **0–10%**.
3. Tick the friends you want to remove. Look out for favorites (★): Simple doesn't protect them.
4. Click **Unfriend N selected…**, go through the confirmations, and type the number of people to start.
5. Keep using VRCX while it runs in the bar at the top.

The **Tutorial** button in the panel shows you each part step by step.

Other useful combinations, in **Advanced**:

- **Orange, sorted by % Orange** (people who are almost always orange, even if they switch now and then, come first)
- **Red + Same status 3+ months**
- **All + Not online for 12+ months** (everyone inactive for a year, whatever their status)
- **Orange + Not online for 3–6 months** (drag both slider handles to pick a range)
- **Orange + Time together at 0** (both handles at 0: orange friends you've never been in an instance with)
- **Orange + Not online for 6+ months**

## How it works

VRCX loads a file called `custom.js` from its data folder at startup and runs it inside its window. This project's `status-report.js` is installed as that file. It reads:

| Data | Source |
|---|---|
| Status changes, online/offline events, unfriend log | VRCX's local database (`%AppData%\VRCX\VRCX.sqlite3`), read with `SELECT` queries. The only write: after an unfriend, the same Friend Log entry VRCX itself would add (see Safety) |
| Current status, online state, last login, favorites | VRCX's live friend list (already loaded from VRChat by VRCX) |
| Time together, joins | VRCX's game log (`gamelog_join_leave`), the same data VRCX uses for a profile's time spent and join count |
| Mutuals | VRCX's mutual friends graph (the same data as *Charts → Mutual Friends*; fetch it with **Update mutual friends**). For each friend VRCX has fetched, it stores their full mutual list, so the count is exact. |

The script only talks to VRChat for the two actions you explicitly confirm: **unfriending** and **sending a friend request**. Both go through VRCX's own request service, using your existing VRCX login. The script doesn't read or store passwords or tokens.

## Requirements

- **Windows** with **VRCX** installed and logged in. Tested on VRCX **2026.09.16**.
- VRCX should have been running for a while: status history only goes back to when *your* VRCX started recording (see [Limitations](#limitations)).
- Optional: **Python 3.9+** for the [standalone scripts](#standalone-scripts).

## Installation

### Option 1: install script (recommended)

1. Download or clone this repository.
2. In the repository folder, run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

   This copies `status-report.js` to `%AppData%\VRCX\custom.js`. If you already had a different `custom.js`, it's backed up first as `custom.js.bak-<date>`.
3. **Restart VRCX.**

### Option 2: manual

1. Copy `status-report.js` from this repository to the path below, **renamed to `custom.js`** (VRCX only loads a file with that exact name):

   ```
   %AppData%\VRCX\custom.js
   ```

   (Paste `%AppData%\VRCX` into the File Explorer address bar to open the folder.)
2. **Restart VRCX.**

> VRCX only loads one `custom.js`. If you already use one for something else, you'll need to combine them.

### Updating

Pull or download the latest version, run the install script again (or copy `status-report.js` to `custom.js` again), then restart VRCX.

## Usage

Open **Status Report** in the VRCX sidebar or press **Ctrl+Shift+O**. New to it? Click **Tutorial** next to the tabs for a guided tour that highlights each part with a short explanation. It covers the mode you're in, so run it once in **Simple** and once in **Advanced**. **Next** / **Back** (or → / ←) move between steps, **End tour** (or Esc) stops it. **Esc** or **Close** closes the panel; **Refresh** reloads the data.

### Report

The panel fills the VRCX window. Pick **Simple** or **Advanced** at the top of the sidebar on the left; your choice is remembered. Switching to Simple clears the advanced filters. The filters that are on show as **pills** above the list. Click **×** on a pill to remove that filter, or **Reset all** / **Clear all** to start over.

**Simple** shows Name, Availability, Time together, Joins and Mutuals, with these filters:

| Filter | Options |
|---|---|
| Search | Matches display names |
| Availability | Tick the box, then drag the two handles from **0%** to **100%**, e.g. *0–10%*. Friends without enough data (**N/A**) are left out while it's on. |

**Advanced** adds more columns and these filters:

| Filter | Options |
|---|---|
| Status | All · Blue · Green · Orange · Red, with counts. *Unknown* means they haven't been online while VRCX was running yet. Counts follow the other filters. |
| Status unchanged for | Same kind of slider: tick the box, then drag the handles, e.g. *3–6 months* or *12+ months*. Unticked means any. |
| Not online for | Tick the box, then drag the two handles to set a range from **1** to **12+** months, e.g. *3–6 months* or *6+ months*. With the right handle at 12+ there's no upper limit. Unticked means any time. |
| Time together | Tick the box, then drag the two handles from **0** to **100+ hours** in steps of 10, e.g. *0–10 h* or *20+ h*. Both handles at 0 means *Never met*. With the right handle at 100+ there's no upper limit. Unticked means any. |
| Protection: Never select anyone who went offline with that status | On by default. Protects people who have been offline for most (75% or more) of the time they've had their status, e.g. *orange for 3 months, offline for 3 months*: they likely just forgot to change it before logging off. **This also protects most long-inactive friends**, so untick it when cleaning up people who haven't been online for months. |
| Protection: Never select favorites / anyone online now | On by default. |
| | Protected people still appear in the list, but with a dash instead of a checkbox. Hover the dash to see why. **Protection only applies in Advanced. In Simple, anyone can be ticked**, and the confirmation warns you about favorites and recently online people. |
| View: Show status history bars | On by default. Untick to hide the coloured bars; the private % stays. Remembered between sessions. |

**Each row shows** (% of time, Last online and History · private are only in **Advanced**):

| Column | Example |
|---|---|
| Name | Click it to open their VRCX profile. ★ marks a favorite. |
| % of time | Share of their **online** time they've spent in the status picked in the Status list (with *All*: their current status), e.g. *82%*. The header says which status, e.g. *% Orange*. The dot is the status they have set now. Hover for how long they've had it, their top two statuses and how many hours it's based on. A grey **~82%** means under 5 hours online recorded, so it can still change a lot; **N/A** means under 1 hour. |
| Availability | See *Availability* below. |
| History · private | One bar for their status and privacy over time: the **colour** is their status, **tall** means you could see where they were, **low** means they were in private, and **dim** means offline. Hover it for the date and details. The number is the share of their online time spent in private; hover it for how much of that was while *Green or Blue*. **VRChat always shows people on Orange or Red as private**, wherever they really are. |
| Last online | *Online now*, *Last online 3 months ago*, or *Not seen online since …* |
| Time together | Total time you've spent in the same instance, e.g. *8h 7m*, or *Never met*. Hover for the last time you were together. |
| Joins | How many different instances you've been in together |
| Mutuals | How many of your friends are also their friends. A plain number is exact. A grey **≥ N** or **?** means VRCX hasn't fetched that friend's mutuals yet, so only a minimum is known. A grey **Hidden** means they hide their mutual friends on VRChat, so the real number can't be fetched at all (this is different from a real **0**). The header line shows how many are fetched and when they were last updated. |

The **history bar** can be turned off under *View*; the private % stays. In wide windows it's on the right of the row; in narrower ones it sits under it. It runs from when VRCX started recording to now.

Click a column header to sort. Sorting by **% of time** puts the people who spend the most time in that status at the top.

The % only counts time they were **online**: someone who switches to orange and then logs off for 3 months doesn't become 75% orange. Offline stretches are dim in the history bar. It only knows about sessions while VRCX was running, so it gets more reliable the longer you use it.

#### Availability

How often you can join a friend **while they're online**, as one number: green from 60%, yellow from 30%, red below. It's the main column in **Simple**, and also shown in **Advanced**.

Each friend's online time is sorted into:

| Online time spent | Counts as |
|---|---|
| Blue, wherever they are | joinable |
| Green, somewhere you can see (public, friends, friends+, group) | joinable |
| Green, in private | not joinable |
| Orange or Red | not joinable |

- So always Green but always in private scores the same as always Orange: **0%**. Always Blue is **100%**.
- **All online time counts the same**, however long ago: a month joinable and a month not joinable is **50%**. Offline time doesn't count.
- **N/A** means there isn't enough data: under 1 hour online recorded. A grey **~** means under 5 hours, so it can still change a lot. Both sort below the solid scores.
- **Updated once a day**, the first time you open the panel that day, so it doesn't jump around. Everything else in the panel is live.
- Hover the score to see the hours behind it.

"Somewhere you can see" doesn't guarantee a spot: the instance can be full, or limited to a group you're not in.

#### Updating mutual friends

The blue **Update mutual friends** button at the top fetches who your friends' mutual friends are, so the **Mutuals** column is complete. It uses VRCX's own fetch (the same as *Charts → Mutual Friends*, at most 5 requests a second), and you can keep using VRCX while it runs. You get two choices:

- **Fetch missing only (N)**: only friends who haven't been fetched yet. Each one is saved as soon as it's fetched, so stopping keeps what was done.
- **Update everyone (N)**: refetches all friends so the counts are current (roughly 4 minutes for 900 friends). VRCX saves it when it finishes; stopping keeps the previous data.

While it runs, the button shows the progress (e.g. *Fetching mutuals 120 / 300*); click it again to stop. The list refreshes by itself when it's done.

#### Unfriending

1. Filter the list down to the people you want (or stay on **All** to pick from everyone).
2. Nobody is ticked to start, and switching tabs clears the selection. **Tick the people to remove**, or use **Select all** to tick everyone shown, then untick anyone to keep. **Select none** clears it.
3. Click **Unfriend N selected…** and go through the confirmations:
   1. Summary of the filter and count
   2. The full list of names, with warnings for favorites and anyone online in the last 30 days
   3. A reminder that unfriending can't be undone
   4. Choose a speed and type the exact number of people to start

   For **fewer than 10 people** it's shortened to 2 steps: (1) the filter and the full list of names, with the same warnings, then (2) the can't-be-undone reminder, speed, and typing the number.
4. A small **progress bar at the top of the window** shows who is being removed. The panel stays open and people drop out of the list as they're removed; you can also close the panel and keep using VRCX while it runs. **Log** shows each removal, **Open** brings the panel back, and **Stop** works at any time. When it's done, the bar shows the result; click **Close** to dismiss it.

### Removed

- Lists everyone VRCX's Friend Log recorded as unfriended (by you or by them) who isn't your friend again.
- The **How** column shows *Status Report* for people removed with this tool.
- Filter by *last 24 hours / 7 days / 30 days* or *only removed by Status Report*, and search by name.
- **Send friend request** sends a normal friend request after one confirmation. They have to accept it.

## Status colours

Colours match VRChat's status menu:

| Colour | VRChat status |
|---|---|
| 🔵 Blue | Join Me |
| 🟢 Green | Online |
| 🟠 Orange | Ask Me |
| 🔴 Red | Do Not Disturb |
| ⚪ Grey | Unknown (not seen online yet) |

In VRChat, a status is a setting that **stays set while someone is offline**. The panel filters on the status people have set, and adds *· offline* to anyone who isn't on right now.

## Safety

Unfriending in VRChat is **permanent**: the only way back is a new friend request that the other person accepts. The script is built around that:

- **Opt-in selection:** nobody is ticked until you tick them.
- **In Advanced, favorites and anyone online now are protected** by default and can't be ticked. Simple has no protection, but the confirmation warns you about favorites and people who were online recently.
- **4 separate confirmations** (2 for fewer than 10 people), the last one always requiring you to type the exact number of people.
- **Rate-limit aware:** choose *Fast* (no pause, like VRCX's built-in Bulk Unfriend), *Normal* (1 s, default) or *Careful* (4 s). If VRChat replies "too many requests", the run pauses, retries and slows down automatically.
- **Stop** at any time. Friends already removed stay removed; the rest are untouched.
- Every removal is logged in VRCX's Friend Log straight away, exactly as VRCX logs an unfriend it notices: an `Unfriend` entry in the friend log history, and the person is taken off VRCX's current friend log and friend list. They leave **Report** and show up in **Removed** at once, with no VRCX restart. (Without this, VRCX would only notice on its next full friend-list reload, usually a restart.)

VRChat doesn't publish its API limits and does monitor unusual account activity. For a first run, try **one** person and check they're gone before doing a large batch. You use the unfriend feature at your own risk.

## Limitations

- **History starts when your VRCX started recording.** If VRCX first saw someone already on a status, the time is shown as "at least …".
- **VRCX only records while it's running.** A status change made while VRCX is closed is only noticed, and timed, when VRCX next sees that friend. *Last online* also uses VRChat's last-login time from VRCX's friend list, so it's usually accurate even for long absences.
- **Unknown statuses:** VRChat only shows someone's status while they're online, and VRCX only writes it down when it *changes*. So Status Report also notes every online friend's status itself, once a minute while VRCX is running (stored on your PC, in VRCX's local storage). With a new or reset VRCX history most friends start as *Unknown* and fill in the first time they're online while VRCX is open. The panel doesn't need to be open.
- **Time together only covers what VRCX logged.** The game log is recorded while VRChat and VRCX are both running, from when you started using VRCX. *Never met* means not in the same instance since then, not never.
- **Friends only.** VRCX doesn't track non-friends, and neither does this script.
- **Uses VRCX internals** (`custom.js`, its database bridge, its request service, its sidebar markup), not an official plugin API. A VRCX update may break part of the panel until this script is updated; VRCX itself keeps working.
- **Windows VRCX only.** The Linux build uses a different bridge and is untested.

## Uninstalling

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

or delete `%AppData%\VRCX\custom.js`, then restart VRCX. If the installer backed up an earlier `custom.js`, rename the `custom.js.bak-<date>` file back to `custom.js` to restore it.

## Standalone scripts

The [`tools/`](tools) folder has two read-only Python scripts that read VRCX's database without the panel. Neither one changes anything.

| Script | What it does |
|---|---|
| `tools/make_report.py` | Builds `friends_report.html` (a filterable, sortable status report) next to the script and opens it in your browser. |
| `tools/orange_report.py` | Prints friends currently on a given status and for how long, in the terminal. |

```bash
python tools/make_report.py
python tools/orange_report.py --min-days 7
python tools/orange_report.py --status busy --csv busy.csv
```

These only use VRCX's database, so they don't know who is online right now.

## Privacy

- Everything runs locally on your PC. Nothing is sent anywhere except the unfriend and friend-request calls you confirm, which go to VRChat through VRCX.
- Generated reports (`friends_report.html`, CSV exports) contain your friends' names and IDs. They're in `.gitignore`; don't share or commit them.

## Troubleshooting

| Problem | Try |
|---|---|
| No **Status Report** in the sidebar | Restart VRCX. If there's still no entry, a small **Status report** button appears bottom-right instead; the panel works the same. Check the file is named exactly `custom.js` in `%AppData%\VRCX`. |
| Panel says *Could not read VRCX data* | VRCX hasn't finished loading or you're logged out. Log in, wait a moment, then press **Refresh**. |
| A row has a dash instead of a checkbox | It's a favorite or someone online now, protected by the *Never select* options. Untick those options to allow selecting them. |
| Mutuals show **?** or a small **≥ N** | VRCX hasn't fetched those friends' mutuals yet. Click **Update mutual friends** and choose **Fetch missing only**. |
| *Couldn't fetch mutual friends* / *not updated* | If you hide your own mutual friends on VRChat, VRCX can't fetch anyone's. An *Update everyone* that was stopped keeps the old data. |
| Clicking a name opens the browser instead of VRCX's profile | VRCX's internals changed; the browser link is a fallback and still works. |
| *Can't unfriend from here* | This VRCX version doesn't expose its request service to scripts. Report and Removed still work. |
| Unfriending pauses with a countdown | VRChat asked for fewer requests. Wait; it resumes and slows down by itself. |

---

## License

Copyright © 2026 AizenDove.

Released under the [GNU General Public License v3.0](LICENSE) (GPL-3.0). In short:

- **You can** use, copy, modify and share this project, including in your own projects.
- **If you share a modified version** (or anything built on this code), you must release its full source code publicly under the same GPL-3.0 license, keep the copyright and license notices, and say what you changed.
- **No warranty.** The software is provided as is; you use it at your own risk (see the caution at the top).

This summary isn't legal advice; the [LICENSE](LICENSE) file is the actual terms.
