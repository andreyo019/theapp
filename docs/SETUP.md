# Setup

You do this once. Do parts 1 to 3 on a computer and part 4 on your phone.

You need your **university** Google account (that is where Moodle's emails
arrive) and your Moodle login.

## 1. Put the script in your Google account

The script checks Moodle, stores your tasks and sends the questions.

1. Sign in to your university Google account and open
   [script.new](https://script.new).
2. Click **Untitled project** and name it `Uni tasks`.
3. Delete everything in the editor. Open
   [Code.gs](https://raw.githubusercontent.com/andreyo019/theapp/main/apps-script/Code.gs),
   select all, copy it, and paste it into the editor.
4. Click the gear icon (**Project Settings**) and tick **Show "appsscript.json"
   manifest file in editor**.
5. Go back to the editor (**< >**) and open `appsscript.json`. Replace its
   content with
   [this file](https://raw.githubusercontent.com/andreyo019/theapp/main/apps-script/appsscript.json).
6. Press **Ctrl+S** to save.
7. Open `Code.gs`, choose **setup** in the list next to **Debug**, and press
   **Run**.
8. Google asks for permission. Tick **every** box. If it says the app is not
   verified, that is because it is your own private script: choose
   **Advanced**, then **Go to Uni tasks**.
9. The log at the bottom shows `Your key: …`. Copy the key and keep it private.
   It opens your task list.

The script can read your email and calendar but cannot change or send anything.
From email it only reads the subject lines of Moodle's submission receipts.

## 2. Give the script an address

1. Press **Deploy**, then **New deployment**.
2. Click the gear next to **Select type** and choose **Web app**.
3. Set **Execute as** to **Me** and **Who has access** to **Anyone**.
   ("Anyone" can reach the address, but it answers only with your key.)
4. Press **Deploy** and copy the **Web app URL**. It ends in `/exec`.

No "Anyone" in the list? See [If your university blocks it](#if-your-university-blocks-it).

## 3. Connect the website and Moodle

1. Open <https://andreyo019.github.io/theapp/>.
2. Paste the web app address and the key, and press **Connect**.
3. In Moodle, open the **Calendar** page. Choose **Import or export
   calendars**, then **Export calendar**. Pick any options and press **Get
   calendar URL**. Copy the link. (If your Moodle is in another language, add
   `/calendar/export.php` to its address to open the export page directly.)
4. On the website, open **Settings**, paste it under **Moodle**, and press
   **Save link**.

During a break Moodle may have nothing to list. "Moodle is linked. It lists no
deadlines right now" means it works.

## 4. Put the app on your Android phone

1. On the computer, open **Settings** on the website, then **Connect your
   phone**, then **Show the code**.
2. Scan it with the phone's camera and open the link in **Chrome**.
3. Press **Turn on** next to the line about notifications and allow them.
4. Press **Install**. If you do not see it, open Chrome's menu (⋮) and choose
   **Add to home screen**, then **Install**.
5. In the app, open **Settings** and press **Send a test**. A notification
   should arrive within a few seconds.

If questions arrive late, open Android's settings for Chrome and set
**Battery** to **Unrestricted**.

## How it behaves

- New tasks are found within about an hour. Alerts wait until 08:00 at night.
- Questions come at 18:00. You can change this in **Settings**.
- Yes and No are buttons on the notification. For Done, tap the notification
  and press **Done** in the app.
- No answer by the next day counts as No.
- Moodle emails a receipt when you submit an assignment, and the task is then
  marked done. Quizzes and in-person work send no receipt, so press **Done**
  yourself.
- Calendar events with "deadline" or "дедлайн" in the name also become tasks.
- Moodle does not list tasks without a due date. Add those by hand.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Could not reach the script" | In the script, open **Deploy**, then **Manage deployments**. Check that access is **Anyone**. |
| "The key is not right" | In the script, run **setup** again and copy the key from the log. |
| "Moodle did not accept the calendar link" | It changes when your Moodle password changes. Get a new link and save it. |
| "Google permission is missing" | Run **setup** again and tick every box. |
| "The script last ran …" | Run **setup** again. It restarts the timer. |
| Someone got your key or phone link | In the script's **Project Settings**, delete the script property named `key`, then run **setup**. Connect your devices again. |

## If your university blocks it

If "Anyone" is not offered, or permission is refused, use a **personal** Google
account for the script and do everything else the same. Moodle works as before.
For the emails, open Gmail in the university account, go to **Settings**, then
**Forwarding**, and add your personal address. Then create a filter for the
subject `Підтвердження подання завдання` that forwards to it. If forwarding is
blocked too, press **Done** yourself.

## Updating the script later

1. Replace the content of `Code.gs` with the new version and save.
2. Open **Deploy**, then **Manage deployments**, press the pencil, choose **New
   version** and press **Deploy**. The address stays the same.
