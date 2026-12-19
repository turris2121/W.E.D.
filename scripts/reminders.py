"""Telegram reminders for the Mexico calendar (site/mxdates.js).

Runs once a day at 13:00 UTC = 07:00 Mexico City (.github/workflows/reminders.yml).
- Mondays: a preview of the week (Monday to Sunday), every category; the weekly bond auctions are one line.
- Every day: a reminder of tomorrow's important dates (elections, Banxico and Fed decisions, budget,
  Mexico inflation and GDP, US jobs and inflation, remittances, USMCA). Nothing is sent on a day with nothing.
- In the last 30 days before the calendar runs out (MXD_UNTIL) every message ends with a reminder to add next year.
No state is kept: one run a day means nothing repeats. A manual run sends the same message again.

Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (the same as scripts/alerts.py).
    python scripts/reminders.py --dry-run              print instead of sending
    python scripts/reminders.py --dry-run --date 2027-01-11   as if today were that date
    python scripts/reminders.py --test                 send the next 7 days now (used on push, to check delivery)
Exits 1 if Telegram refuses the message, so a failed delivery shows as a failed run.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATES = ROOT / "site" / "mxdates.js"
SITE = "https://turris2121.github.io/W.E.D./#mxcal"
MX_TZ = dt.timezone(dt.timedelta(hours=-6))  # Mexico City, no daylight saving since 2022

ICON = {"elec": "🗳", "budget": "🏛", "auction": "💵", "banxico": "🇲🇽", "fed": "🇺🇸", "mxdata": "📊",
        "usdata": "📈", "remit": "💸", "trade": "🚢", "holiday": "📅"}
IMPORTANT = re.compile(r"interest-rate decision|inflation|GDP|USMCA|remittances|jobs report", re.I)
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def load_dates() -> tuple[list, str]:
    text = DATES.read_text()
    block = text[text.index("MXD_ROWS = [") + len("MXD_ROWS = "):]
    block = block[:block.index("\n];") + 2]
    block = re.sub(r"^\s*//.*$", "", block, flags=re.M)
    block = re.sub(r",\s*\]$", "]", block.strip())
    until = re.search(r'MXD_UNTIL\s*=\s*"([\d-]+)"', text)
    return json.loads(block), (until.group(1) if until else "")


def important(row) -> bool:
    cat, title = row[1], row[2]
    if len(row) > 5 and row[5]:          # estimated by rule (Fed minutes): not worth a day-before ping
        return False
    return cat in ("elec", "budget") or (cat in ("banxico", "fed", "mxdata", "usdata", "remit", "trade")
                                          and bool(IMPORTANT.search(title)))


def line(row, with_day: bool) -> str:
    d = dt.date.fromisoformat(row[0])
    day = f"<b>{DAYS[d.weekday()]} {d.day}</b> " if with_day else ""
    est = " <i>(estimated)</i>" if len(row) > 5 and row[5] else ""
    return f"{ICON.get(row[1], '•')} {day}{html.escape(row[2])}{est}"


def span(rows, start: dt.date, end: dt.date) -> list:
    return [r for r in rows if start.isoformat() <= r[0] <= end.isoformat()]


def preview(rows, start: dt.date, days: int, title: str) -> str:
    week = span(rows, start, start + dt.timedelta(days=days - 1))
    auctions = [r for r in week if r[1] == "auction"]
    out = [f"<b>{title}</b>"] + [line(r, True) for r in week if r[1] != "auction"]
    if auctions:
        out.append(f"{ICON['auction']} Government bond auction"
                   + ("s" if len(auctions) > 1 else "") + ": "
                   + ", ".join(f"{DAYS[dt.date.fromisoformat(r[0]).weekday()]} {dt.date.fromisoformat(r[0]).day}"
                               for r in auctions))
    if len(out) == 1:
        out.append("Nothing on the calendar.")
    return "\n".join(out)


def build(today: dt.date, rows: list, until: str, test: bool = False) -> str:
    parts = []
    tomorrow = today + dt.timedelta(days=1)
    if test:
        parts.append("✅ Calendar reminders are set up. You'll get the week every Monday and a note the day "
                     "before important dates, at 7 am Mexico City.\n\n"
                     + preview(rows, today, 7, "Next 7 days"))
    elif today.weekday() == 0:
        parts.append(preview(rows, today, 7, f"🗓 Mexico calendar: week of {today.strftime('%b')} {today.day}"))
    soon = [r for r in span(rows, tomorrow, tomorrow) if important(r)]
    if soon and not test:
        parts.append("<b>⏰ Tomorrow</b>\n" + "\n".join(line(r, False) for r in soon))
    if not parts:
        return ""
    if until and (dt.date.fromisoformat(until) - today).days <= 30:
        parts.append(f"⚠ The calendar runs out on {until}. Ask Claude to add next year's dates (site/mxdates.js).")
    parts.append(f'<a href="{SITE}">Open the calendar</a>')
    return "\n\n".join(parts)


def send(text: str) -> str:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        return "not configured"
    body = urllib.parse.urlencode({"chat_id": chat, "text": text, "parse_mode": "HTML",
                                   "disable_web_page_preview": "true"}).encode()
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", body, timeout=30) as r:
            return "sent" if r.status == 200 else f"error {r.status}"
    except urllib.error.HTTPError as e:   # the URL holds the token: report only the status
        return {401: "rejected token (check TELEGRAM_BOT_TOKEN)",
                400: "refused (check TELEGRAM_CHAT_ID is your number and that you pressed Start)"}.get(
                    e.code, f"error {e.code}")
    except urllib.error.URLError as e:
        return f"network error {type(e.reason).__name__}"


def main() -> int:
    args = sys.argv[1:]
    today = dt.datetime.now(MX_TZ).date()
    if "--date" in args:
        today = dt.date.fromisoformat(args[args.index("--date") + 1])
    rows, until = load_dates()
    text = build(today, rows, until, test="--test" in args)
    print(f"{today} ({DAYS[today.weekday()]}), {len(rows)} dates")
    if not text:
        print("Nothing to send today.")
        return 0
    if "--dry-run" in args:
        print(text)
        return 0
    status = send(text)
    print("Telegram:", status)
    return 0 if status in ("sent", "not configured") else 1


if __name__ == "__main__":
    sys.exit(main())
