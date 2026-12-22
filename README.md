# StudyLab

A personal study tracker that runs entirely in the browser (no server, no account).

## Tabs

| Tab | What it does |
|---|---|
| **Home** | Today's time, weekly target ring, last-7-days chart, today's recall list, mini Pomodoro |
| **Study Timer** | Stopwatch for study time. Stop → save with subject, sub-category, topic and notes |
| **Pomodoro** | Focus / short break / long break. Lengths are changeable (default 25 / 5 / 15, long break every 4). Finished focus sessions are logged automatically |
| **Study Log** | Write what you studied today (time + topic + notes). All timer sessions appear here too |
| **Reviews** | Spaced repetition: topics come back on day 1, 3, 7, 14, 30, 60 (editable). Morning notification + `.ics` calendar export for phone alerts |
| **Weekly Targets** | Weekly hour target per subject (e.g. 90h) split into sub-categories (e.g. 3 × 30h). Fills from your logged time; shows hours left and hours needed per day |
| **Progress** | Daily study-time chart (timer / Pomodoro / manual), stats, time by subject, monthly history calendar |
| **Settings** | Timer lengths, daily goal, week start, review days, reminder time, optional Gemini AI key, backup / restore |

## Data

Everything is saved in your browser's `localStorage`. Use **Settings → Export backup** regularly, and **Import backup** to move to another device or browser.

## Optional AI (Google Gemini)

Paste a Gemini API key (from Google AI Studio) in **Settings → AI assistant** to enable:
- **✨ Quiz me** on a review topic: recall questions with answers
- **✨ AI insights** on the Progress tab: advice based on your last 14 days and weekly targets

The key stays in your browser and is sent only to Google's API.

## Run locally

Open `index.html`, or serve the folder:

```
python -m http.server 8000
```
