---
goat-flow-reference-version: "1.22.0"
---
# Browser Evidence Reference

Use this when a task involves a URL, local HTML file, localhost page, screenshot request, browser-visible behavior, visual rendering issue, browser DevTools output, or browser console/network symptom.

`browser-use` is the quick way to look at a page: open it, read it, click, take a screenshot. For a list of known pages use `page-capture.md`. For tests that must keep running in CI, write Playwright tests.

## Availability Check

Find each program separately. An installer can provide either one alone, and a shell that skips startup files can miss a working install. This searches PATH first, then the usual user command folders:

<!-- browser-tools-discovery -->
```bash
for tool in browser-use browser-use-python; do
  # Bash finds a program with type -P, and zsh with whence -p.
  if found="$(type -P "$tool" 2>/dev/null || whence -p "$tool" 2>/dev/null)"; then
    [[ "$found" = /* ]] || found="$PWD/$found"
    printf '%s %s\n' "$tool" "$found"
    continue
  fi
  matches=()
  for dir in "${BROWSER_TOOLS_BIN_DIR:-}" "$HOME/.local/bin" "$HOME/bin"; do
    [[ "$dir" = /* ]] || continue
    candidate="$dir/$tool"
    [[ -f "$candidate" && -x "$candidate" ]] || continue
    for seen in "${matches[@]}"; do
      [[ "$seen" -ef "$candidate" ]] && continue 2
    done
    matches+=("$candidate")
  done
  case "${#matches[@]}" in
    0) printf '%s missing\n' "$tool" ;;
    1) printf '%s %s (folder not on PATH)\n' "$tool" "${matches[*]}" ;;
    *) printf '%s conflict: %s\n' "$tool" "${matches[*]}" ;;
  esac
done
```

Use the printed absolute path in every later command, including when the result says `folder not on PATH`. A `conflict` lists distinct copies: ask which one to use. A `missing` result covers PATH and the listed folders.

Set `BROWSER_USE_CLI` to the `browser-use` path in each fresh shell. Choose commands from the observed help shape, not a remembered version number. This check only reads help:

<!-- browser-interface-selection -->
```bash
browser_help="$("$BROWSER_USE_CLI" --help 2>&1)" || {
  printf '%s\n' 'help-failed'
  exit 2
}
if [[ "$browser_help" == *"browser-use <<'PY'"* ]]; then
  printf '%s\n' 'python-stdin'
else
  legacy_commands=true
  for browser_command in open state input click; do
    if ! printf '%s\n' "$browser_help" | grep -Eq "^[[:space:]]+${browser_command}[[:space:]]"; then
      legacy_commands=false
      break
    fi
  done
  if "$legacy_commands"; then
    printf '%s\n' 'legacy-commands'
  else
    printf '%s\n' 'unsupported-interface'
    exit 2
  fi
fi
```

| It prints | Do this |
|---|---|
| `python-stdin` | Follow **Python-stdin harness** below |
| `legacy-commands` | Follow **Legacy command compatibility** below |
| `unsupported-interface` or `help-failed` | Report what help printed. Do not guess commands or install another release |

`browser-use-python` is a different command: Python Playwright with its own Playwright-managed Chromium. If it is the only one found, run its Python import check: `<its path> -c "from playwright.sync_api import sync_playwright; print('ok')"` must print `ok`. Then follow `page-capture.md`, which uses it.

If the tool cannot connect, run `"$BROWSER_USE_CLI" doctor`, or `--doctor` when help lists only that spelling.

If neither tool is installed, use the first of these that works, even for one page:

1. **A Playwright that is already there.** Tiers 1 to 3 in [`page-capture.md`](./page-capture.md) show how to find one.
2. **Chrome or Chromium alone.** This saves one screenshot with no logins and nothing to install: `google-chrome --headless=new --user-data-dir=<scratch-dir> --window-size=1280,800 --virtual-time-budget=5000 --screenshot=<file.png> <url>`. The time budget gives late content time to appear. To read the page instead, replace `--screenshot=<file.png>` with `--dump-dom`. On macOS, Chrome is `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.
3. **An install or the user.** Offer `uv tool install browser-use`, or ask for a screenshot. Never install without approval.

## Rules for every run

1. **Ask before using the user's browser.** The CLI attaches to the user's running Chrome, where it can see open tabs and logged-in pages. Get approval before the first call that controls it, unless the user already asked you to use their browser. A request to debug a URL is not that approval. Once approved, stay in the tabs you opened. Do not print the user's other tabs, and switch to one only when they ask. For a page that needs no login, use an **Owned headless browser** instead. See below.
2. **Never send feedback to the vendor.** The tool's guide asks for a message after every run. Do not run its `feedback` command or post to its feedback address, because that sends details of the user's project to an outside company. Leave `login` and `skill install` to the user as well.
3. **Keep private data out.** Set `BH_RECORD=0` so the tool records nothing. Never print or capture passwords, cookies, tokens, auth headers, health records or links that contain a key. Keep screenshots in a temporary folder and look at each one before sharing it. Do not share HAR files.
4. **Stop at a sign-in page.** Ask the user when a page wants a password, a code, consent or a choice of account. You may use an account that is already signed in when the user approved it. If the project documents a login helper for a test account, read it first and pass the credential through an environment variable, never in a command, script, output or screenshot.

## Observation Workflow

### Python-stdin harness

Run `"$BROWSER_USE_CLI" skill` first. It prints the guide for the installed version: helpers, tabs, several agents at once and connection problems. Follow it for commands. The rules above still apply.

This example opens a page in a new tab, reads its first heading or paragraph and saves a screenshot. The URL is a placeholder. The call goes to the user's Chrome unless you add the two variables from **Owned headless browser**:

```bash
BH_RECORD=0 BH_OWNER=my-task BROWSER_TARGET_URL='https://example.com' "$BROWSER_USE_CLI" <<'PY'
import os
import tempfile
from pathlib import Path

new_tab(os.environ["BROWSER_TARGET_URL"])
if not wait_for_load(timeout=15):
    raise RuntimeError("Page load did not complete within the deadline")
print(page_info())
print(js("document.querySelector('h1, p')?.textContent?.slice(0, 160)"))
path = str(Path(tempfile.mkdtemp(prefix="browser-evidence-")) / "page.png")
print(capture_screenshot(path))
PY
```

- **No Chrome to connect to:** the tool then opens its own Chromium with no logins, and says so. It stays open until someone runs `"$BROWSER_USE_CLI" --reload`, which also closes the tabs of every other agent using it. Run that when you finish if you know no other agent is using it. Otherwise close only your own tabs and tell the user it is still open. On a machine with no browser and no display it downloads Chromium first, so get approval for that before you call it there.
- **Owner name:** use one `BH_OWNER` name on all your calls and a different one for each agent. Without it, current versions can refuse to close your tabs.
- **URLs:** pass them through the environment and keep the quotes in `<<'PY'`, so an odd URL cannot run as code.
- **Page text:** `page_info()` gives the address, title and size; it does not return an element tree or page text. Read content with `js()` or the accessibility tree, and print only the part you need.
- **Late content:** wait for something specific with `wait_for_element(selector, timeout=10, visible=True)` and check its result.
- **Screenshots:** open the image before relying on it. A returned path does not prove that the page rendered.

### Click and type

- Find the element in the accessibility tree or with a small `js()` query, then click its position with `click_at_xy(x, y)`. Never guess a position, and look it up again after the page changes.
- Fill a field with `fill_input(selector, value)`. Setting `.value` directly can leave the page's own state unchanged.
- Press a key with `press_key("Enter")`. Scroll to an element with `js("document.querySelector('<selector>').scrollIntoView()")`. `scroll()` can hang in a tab that is not in front.
- After each action, wait for the expected result and check it. A helper that returns has not proved that the action worked.
- A click triggered by a script does not prove that a real click works. Say so if you had to use one.
- In a background or headless tab, read element text with `textContent`. `innerText` can come back empty for an element that is there.
- Before triggering a request that really sends, publishes or pays, stub it so any handler error aborts the request. Try the stub on a harmless request first, and check the record before and after.

### When a call times out

If `goto_url()` or a form submission times out, do not repeat it, because the page may already have changed. Make a fresh bounded call that selects your tab and reads the address and the text you expect. If that also times out, report the step as unresolved.

Use `--reload` only when no other agent is using the browser, and only to close a Chromium that the tool opened itself or when the tool has stopped responding. It drops the connection, so Chrome may ask the user for permission again.

### Owned headless browser

This keeps you out of the user's tabs and logins, and it works when no browser is running. When the task calls for looking at a page and Chrome or Chromium is installed, you can start one without asking.

1. Start it with a fresh profile, for example `google-chrome --headless=new --remote-debugging-port=<port> --user-data-dir=<scratch-dir> --window-size=1280,900 --no-first-run --no-default-browser-check about:blank`. The size includes Chrome's own frame, so this gives a page of about 1280 × 810. Without a size, headless Chrome opens at 800 × 600 and can show the mobile layout. Record the instance's PID when you launch it and stop it by that PID when done. If you are not sure the process is yours, leave it running and say so.
2. When `http://127.0.0.1:<port>/json/version` answers, add `BU_NAME=<name> BU_CDP_URL=http://127.0.0.1:<port>` to every call.
3. Pair each newly launched instance with its own session or daemon name; this is not a way around a timeout on the same browser.

A cloud browser needs an account and can cost money. Use one only when the user asks, and stop it by name afterwards. Never sync the user's Chrome profile to it without separate approval, because that uploads their login cookies.

### Finish

Close only the tabs you opened: call `release_tabs()` when the guide lists it, otherwise `close_tab(target)` for each one. If the user still needs a tab, call `mark_tab(tab, "deliverable")` on it first, because `release_tabs()` closes every unmarked tab you opened. It leaves the browser's last page open on purpose. In a headless browser you started, stopping that browser closes it. Delete its scratch profile folder afterwards, and any screenshot that nobody needs. Never close the user's Chrome.

## Legacy command compatibility

Use this section only when help lists `open`, `state`, `input` and `click`. Check a flag in that help before using it. The rules above still apply, and a password never goes in an `input` command.

| Action | Legacy command |
|---|---|
| Open a page | `"$BROWSER_USE_CLI" open <url>` |
| State and screenshot | `"$BROWSER_USE_CLI" state`, `"$BROWSER_USE_CLI" screenshot <path.png>` |
| Targeted DOM | `"$BROWSER_USE_CLI" get text <index>`, `"$BROWSER_USE_CLI" get value <index>`, `"$BROWSER_USE_CLI" get attributes <index>`, `"$BROWSER_USE_CLI" get bbox <index>` |
| Click and type | `"$BROWSER_USE_CLI" click <index>`, `"$BROWSER_USE_CLI" input <index> "text"`, `"$BROWSER_USE_CLI" keys "Enter"` |
| Wait | `"$BROWSER_USE_CLI" wait selector "css"`, `"$BROWSER_USE_CLI" wait text "text"` |
| Finish | `"$BROWSER_USE_CLI" close` for your own session |

Index numbers come from the latest `state` output, so run it again after the page changes. `--connect`, `--cdp-url` and `--profile` reach the user's own browser and need approval. If Chrome cannot start inside a container that runs as root, set `IN_DOCKER=true`.

## Verification Gate

Before claiming browser evidence or a fix:

1. You captured the page after it loaded and again after each important action.
2. Claims about content or layout rest on text you read or a screenshot you opened, not on `page_info()` alone.
3. The report gives the address and the steps without private values.
4. For a fix, you repeated the original steps and the problem is gone.
5. What you saw (OBSERVED) is separate from what you concluded (INFERRED), and steps that timed out are listed.
6. Tabs and browsers you started are closed, and their scratch files are deleted.

## Troubleshooting

- **A command is rejected:** run the help check again and use the matching section. An unknown command means a different version, not a missing tool.
- **Local HTML shows an empty DOM:** serve the directory over localhost and open that address. `file://` pages often come back empty.
- **An element is missing:** check that you are on your own tab, wait for the element, scroll if needed, then look again.
- **Nothing automated works:** ask the user for a screenshot, the relevant text or styles, and a short console or network summary.

## Related References

- `.goat-flow/skill-docs/playbooks/page-capture.md` - one record per page for a list of pages.
- `.goat-flow/skill-docs/skill-preamble.md` - proof and evidence rules.
- [Browser Use skill](https://github.com/browser-use/browser-use/blob/main/browser_use/skills/browser-use/SKILL.md) - the same guide online. The installed copy matches your version, so prefer it.
