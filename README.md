# VRCX Status Report

A script that runs inside [VRCX](https://github.com/vrcx-team/VRCX). It shows which VRChat friends you can rarely join, and unfriends the ones you pick.

> [!CAUTION]
> All data comes from VRCX's local records and may be incomplete or wrong. Unfriending is permanent. **Use at your own risk.** This project is not affiliated with VRChat or VRCX.

![Simple view: each friend with their availability](docs/screenshots/report.png)

## Install

Download this repository. Run this in PowerShell from its folder, then restart VRCX:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Or copy `status-report.js` to `%AppData%\VRCX\custom.js` yourself. It must have that name, and VRCX loads only one `custom.js`.

Open it from **Status Report** in the VRCX sidebar, or press **Ctrl+Shift+O**.

## Use

- **Simple:** search, filter by availability, tick people, unfriend. **Nobody is protected here**, so watch for favorites (★).
- **Advanced:** more filters and columns, a status history bar, and protection for favorites, people online now, and people who went offline with their current status.

The **Tutorial** button explains each part. **Removed** lists former friends, with a button to send a friend request. **Update mutual friends** fills in the mutuals column.

You confirm twice to unfriend fewer than 10 people, and four times for 10 or more. You always type the number of people. You can stop at any time.

## Availability

How often you can join someone **while they are online**.

| Counts as joinable | Does not count |
|---|---|
| Blue anywhere, or Green somewhere you can see | Orange, Red, or Green in private |

Offline time does not count. It updates every hour. **N/A** means under 1 hour has been recorded.

## Screenshots

These show made-up friends.

![Advanced view](docs/screenshots/advanced.png)

![Checking the list before unfriending](docs/screenshots/confirm-step2.png)

![Removed friends](docs/screenshots/removed.png)

## Good to know

- Your history starts when VRCX started recording, and only grows while VRCX is running.
- Everything runs on your PC. Only unfriending, friend requests and the mutual friends fetch contact VRChat.
- It relies on VRCX's internals, so a VRCX update could break it.
- Nothing in the sidebar? Restart VRCX and check the file is named `custom.js`.
- To uninstall, run the install command again with `-Uninstall` on the end.
- [`tools/`](tools) has two optional read-only Python scripts: `make_report.py` builds a web page report, and `orange_report.py` prints a list.

## License

Copyright © 2026 AizenDove. [GPL-3.0](LICENSE): you may use and change it, and if you share your version, you must publish its source under the same license.
