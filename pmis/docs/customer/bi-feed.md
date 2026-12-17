# BI feed: connect your reporting tool

Where: Settings, Data, BI feed. The feed is **switched off by default**; a System Admin switches it on.

The BI feed is a read-only JSON feed of the report datasets of the workspace, made for tools like Power BI, Tableau and Excel. Your tool calls a URL with a personal API token, and the feed answers as **you**: you only ever see what your own account may see (rights and region). Every read is written to the audit log, and a token may call at most 120 times a minute.

## Before you connect

1. Ask a System Admin to switch the feed on (Settings, Data, BI feed) and to name your account as an owner of the feed. The admin also sets the row cap (1000 rows a page by default).
2. Make the token: your profile, API tokens, New token. Choose the scope **BI feed (reports:bi_read)** and nothing else (the BI scope is always held alone). Copy the secret at once: it is shown only once.
3. The base URL is `https://<your-server>/api/v1/bi/datasets`. It answers **GET** only.
4. Every call sends the header `Authorization: Bearer pmt_...` (your token secret).
5. The list call `GET /api/v1/bi/datasets` shows the datasets and the row cap in force. One dataset is read with `GET /api/v1/bi/datasets/<key>?page=1&page_size=500`. `page_size` may not pass the row cap. The answer carries `page`, `page_size`, `row_cap`, `total_rows`, `has_more`, the `columns` and the `rows`; keep asking for the next page while `has_more` is true. Where a dataset supports it, you can narrow with `region_id`, `from` and `to` (dates as YYYY-MM-DD).

## Power BI

Get Data > Web > **Advanced**: put the dataset URL in the URL parts, and add the HTTP request header `Authorization` with the value `Bearer <your token>`. Power BI reads the JSON answer; convert `rows` to a table and expand the records. For more than one page, ask for one page per query or use a `List.Generate` query that follows `has_more`.

Not connected to a real Power BI during this build; the feed answers the plain JSON that Power BI's Web connector reads natively. Verify the first connection, and a scheduled refresh, against your own Power BI before you rely on it.

## Excel (Power Query)

Data > Get Data > From Other Sources > From Web > **Advanced**: the dataset URL, plus the header `Authorization: Bearer <your token>`. Convert the JSON to a table from `rows`. Same paging note as Power BI.

Not verified with a real Excel in this build.

## Tableau

Tableau has no plain "JSON over HTTP with a bearer header" connector. Two usual ways: a small Web Data Connector page that calls the feed and hands Tableau the rows, or a staging step that writes the pages into a database Tableau reads.

Not verified with a real Tableau in this build.

## Metabase

Metabase does not read a bearer-token JSON feed natively. The usual way is a staging step: a small script or cron reads the pages and writes them into a table (PostgreSQL or another database Metabase reads), and Metabase questions run on that table.

Not verified with a real Metabase in this build.

## Superset

Apache Superset has no native JSON-REST source. Stage the pages into a database as for Metabase, then register that database in Superset.

Not verified with a real Superset in this build.

## Grafana

Install the **Infinity** data-source plugin (it reads JSON over HTTP with headers). Add an Infinity source: URL is the dataset URL, method GET, header `Authorization: Bearer <your token>`, and parse the `rows` root. One source per page, or follow `has_more` in the query.

Not verified with a real Grafana and the plugin in this build.

## Looker Studio

Looker Studio has no native bearer-token JSON source. The usual ways are a Community Connector, or staging through Google Sheets (an Apps Script that reads the pages and fills a sheet).

Not verified with a real Looker Studio in this build.

## What the feed never does

- No writes and no files: GET only, and the download and export paths stay closed to tokens.
- Nothing beyond your own account: the feed cannot show data your account may not see, and it stops the moment the switch is turned off or your account is removed from the owners.
- No more than 120 calls a minute on one token; past that the answer is 429 (wait a minute and continue).

## What we could not verify

None of the tools above was connected during this build. Every tool section is written from the tool's own documentation of its JSON or web connector, against the feed's plain paged JSON. The list call and the dataset pages themselves are covered by the automated tests of the system. Verify the first connection with your real tool before you build reports on a schedule.

## الشرح بالعربية

يمكن للنظام تقديم موجز للقراءة فقط لبيانات التقارير إلى أداة ذكاء الأعمال. وهو مطفأ افتراضيًا.

1. يشغّل مدير النظام الموجز من الإعدادات عبر حفظ الإدارة المدقَّق. يحمل الإعداد مفتاح التشغيل وسقف الصفوف لكل نداء (1000 افتراضيًا) وحسابات المالك المسموح لها بالقراءة.
2. نطاق رمز منفصل `reports:bi_read` يُحمل وحده. ولا يصدر إلا لحساب مسمّى، وفقط ما دام الموجز يعمل.
3. بوابة تفحص كل نداء، وكل قراءة تترك قيد تدقيق. لا يُضاف جدول ولا عرض ولا دور ولا مفتاح صلاحية جديد.
4. موازنة النداءات اليومية. في الإعداد نفسه موازنة يومية للنداءات من 0 إلى 100000، والقيمة 0 تعني بلا موازنة وهي الافتراضية. عند ضبط موازنة تحسب البوابة قراءات المالك خلال اليوم (بالتوقيت العالمي UTC) من سجل التدقيق وترفض النداءات التالية بالرمز `rate_limited` حتى منتصف الليل UTC. وتعرض نقطة `/bi/datasets` الموازنة (`daily_budget`) والمستخدم حتى الآن (`daily_used`).
# Report feed for business intelligence tools (EN / AR)

## English walkthrough

The system can offer a read-only feed of report data to a business intelligence tool. It is off by default.

1. A System Admin switches the feed on in Settings, through the audited admin save. The setting holds the on or off switch, a row cap per call (1000 by default) and the owner accounts that may read.
2. A separate token scope, `reports:bi_read`, is carried on its own. It is issued only to a named account, and only while the feed is on.
3. A gate checks every call, and every read leaves an audit entry. No new table, view, role or permission key is added.
4. Daily call budget. The same setting has a daily budget of calls, from 0 to 100000. 0 means no budget, and that is the default. When a budget is set, the gate counts the owner's reads of the day (in UTC) from the audit log and refuses further calls with `rate_limited` until midnight UTC. The datasets endpoint `/bi/datasets` shows the budget (`daily_budget`) and the use so far (`daily_used`).

## الشرح بالعربية

يمكن للنظام تقديم موجز للقراءة فقط لبيانات التقارير إلى أداة ذكاء الأعمال. وهو مطفأ افتراضيًا.

1. يشغّل مدير النظام الموجز من الإعدادات عبر حفظ الإدارة المدقَّق. يحمل الإعداد مفتاح التشغيل وسقف الصفوف لكل نداء (1000 افتراضيًا) وحسابات المالك المسموح لها بالقراءة.
2. نطاق رمز منفصل `reports:bi_read` يُحمل وحده. ولا يصدر إلا لحساب مسمّى، وفقط ما دام الموجز يعمل.
3. بوابة تفحص كل نداء، وكل قراءة تترك قيد تدقيق. لا يُضاف جدول ولا عرض ولا دور ولا مفتاح صلاحية جديد.
4. موازنة النداءات اليومية. في الإعداد نفسه موازنة يومية للنداءات من 0 إلى 100000، والقيمة 0 تعني بلا موازنة وهي الافتراضية. عند ضبط موازنة تحسب البوابة قراءات المالك خلال اليوم (بالتوقيت العالمي UTC) من سجل التدقيق وترفض النداءات التالية بالرمز `rate_limited` حتى منتصف الليل UTC. وتعرض نقطة `/bi/datasets` الموازنة (`daily_budget`) والمستخدم حتى الآن (`daily_used`).
