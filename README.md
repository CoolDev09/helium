<div align="center">
    <img src="resources/branding/app_icon/raw.png"
        title="Helium" alt="Helium logo" width="120" />
    <h1>Helium</h1>
    <p>
        The browser built around privacy, consent, and comfort.
    </p>
    <a href="https://helium.computer/">
        helium.computer
    </a>
</div>

## Address bar search shortcuts

This fork opens ordinary desktop address bar searches in the current tab.
The address bar and new tabs share these defaults.

| Key | Destination |
| --- | --- |
| Enter | Perplexity |
| Shift+Enter | Google |
| Ctrl+Enter | ChatGPT with a web search hint. Check for a draft before pressing Send. |

Each of these address bar shortcuts can be disabled separately in
**Settings → Appearance and behavior → Search shortcuts**. New tabs keep
their chosen destinations. By default Ctrl+Enter replaces the address bar's automatic `www.example.com`
completion. The search sends only your query to ChatGPT with its web search
hint. It uses the ChatGPT session in the current browser profile. The query
can appear in browser history.

URLs, bookmarks, explicit site searches and Helium `!bangs` keep their usual behavior.
The shortcuts leave managed and extension-controlled default search providers alone.
They apply when you press the keys, so the configured search engine still controls
suggestions while you type and searches opened with a mouse.

## Compact layout and ChatGPT

The default layout puts the tabs and toolbar on one row. Saved layout choices
take precedence. You can switch layouts in **Settings → Appearance**. In the
default theme the address bar blends into the toolbar, even on hover. Click
the address or press **Ctrl+L** to edit it. Unfinished input, keyboard focus
and high-contrast mode keep their own visual cues.

The toolbar button, shortcuts, context menu, new tab page, assistant panel
and screenshot card ship with the desktop browser. They run with extensions
disabled. The assistant uses a browser-owned WebUI and native tab and
capture commands. No separate installation or developer mode is required.
If you previously installed the optional unpacked assistant, remove that
copy to avoid duplicate shortcuts or a new tab override.

Use the browser address bar for bookmarks,
site search keywords, internal pages and bangs. Choose **Customize** to switch
between dark, light and system colors, change backgrounds or hide shortcuts.

Open **Settings → Appearance and behavior** (`chrome://settings/appearance`)
in a regular profile. The following groups control the native features.

| Settings group | What you can change |
| --- | --- |
| Search shortcuts | Set each search destination, restore individual address bar shortcuts, hide labels or change the address bar border. |
| Search selected text | Pick the providers and where the results open. Turn off all three to hide **Search selection with**. |
| Assistant | Choose sidebar or tab, width, left or right edge and split view. Control the toolbar, context menu, page previews, web drafts, apps, guided actions and API mode. Open a new window after changing the toolbar button. |
| Screenshots and keyboard | Choose the service, empty-question prompt, Enter behavior and timeout. Reassign or disable Alt+Shift+A, W and S independently. |
| New tabs and appearance | Choose the theme, background and visibility of each tool, saved shortcuts and the Assistant button. |

### ChatGPT in the sidebar

1. Press **Alt+Shift+A** or click the Assistant button.
2. Choose **Sign in** or open the panel settings and choose **Sign in with ChatGPT**.
   Finish signing in on chatgpt.com in the new window, then return to Helium.
   Skip this step if you already use ChatGPT in this profile.
3. Choose **Open ChatGPT in sidebar** to chat directly. For a question about
   the current page, check the excerpt, type your question and choose **Open draft**.
4. Review the draft, then press **Send** in ChatGPT. Read the reply and ask
   follow-up questions in the same sidebar. Use **Tools** to return to the page
   controls and **Open chat** to go back to the conversation.

The sidebar displays the ChatGPT website in a separate native web view. It
uses the same browser profile as your regular tabs. The assistant never
asks for a password, copies sign-in cookies or needs an API key for this mode.
The sign-in button always stays available. If you signed in after opening chat,
use **Reload** to reopen ChatGPT. Save any unsent text in the website first.

In the panel settings, **Open replies in** switches between sidebar chat,
a ChatGPT tab and an optional API mode. **All assistant settings** opens
the full browser settings. New tabs have the same shortcut under **Customize**.
Select **Compact**, **Standard** or **Wide** and the preferred side there.
The actual width also depends on available window space.

### Default actions

| Action | How to use it |
| --- | --- |
| Open ChatGPT | Click the speech bubble in the toolbar or press **Alt+Shift+A**. |
| Use connected apps | Choose an app in ChatGPT’s + menu. In Helium, **Apps** adds a request for Gmail, Google Drive or Google Calendar by name. **Manage** opens the corresponding ChatGPT connection page. |
| Ask about a screenshot | On a regular web page press **Alt+Shift+S** and drag. Type a question in the floating card, choose Google, ChatGPT or Perplexity and press Enter. **Cancel** keeps the crop. Escape closes the card. |
| Analyze a saved image | Paste or drop it into the sidebar composer, or use the picture button. |
| Ask about text | Select a passage and right-click it. Choose **Assistant** and then Explain, Translate, Rewrite, Quiz me, Check claims or Ask about selection. |
| Summarize a page | Right-click without selecting text and choose **Assistant → Summarize this page**. Review or edit the excerpt before sending. |
| Start a draft | On a new tab, type a topic and choose Write, Study or Research. |
| Rewrite in place | Highlight text in a text field or editor. Press **Alt+Shift+W**. After ChatGPT replies, highlight the revision, choose **Tools → Review edit** and **Use highlighted ChatGPT reply**, then **Replace selection**. You can also paste the revision. |
| Guide a page | Open the assistant and choose **Guide this page**. Review the list and type a goal. Send in ChatGPT, wait for the response and click **Tools → Review steps**. |

**Connected apps** use the signed-in ChatGPT web conversation. Choose
**Apps → Open ChatGPT** to use the full chat, including its + menu and
@ mentions. **Browse all apps** opens the ChatGPT plugin directory. Select
apps in the panel to name them in the next request. Removing a chip removes
the request for that app. ChatGPT handles actual tool selection and any
authorization. Availability depends on your ChatGPT workspace and model.
The assistant has no Google account permissions. When you choose an app it
removes the automatic page excerpt so you can add it back deliberately.
Connected apps are unavailable in the optional API mode.

Opening the assistant from the toolbar prepares a local preview of the
selected text or readable page. Expand the attachment to review or edit it,
remove it with **×**, or turn off automatic page text in settings.
**Open draft** transfers your
question and attachment to the visible website composer for review. ChatGPT can receive a
draft or upload an image before you press Send. Check the image and text in
ChatGPT before sending. Follow-ups use the linked chat while the panel is
open. Split view falls back to a regular tab when unsupported. The compose
button starts a new chat without deleting the conversation on ChatGPT.
If the source page reloads or changes, the assistant drops its old attachment
and edit targets. Your unsent question in Tools stays in the panel. Use
**Stop** to cancel a pending transfer. Check for anything already inserted
or uploaded before trying again.

If the web composer changes, copy the draft and
paste it in ChatGPT. For images, paste the image and the question separately.
Turning off **Fill drafts on chatgpt.com** switches the sidebar to manual
paste. In tab mode short questions can appear in the URL. Longer prompts
and attachments use the clipboard.

**Guided control** replaces the page excerpt with a list of supported controls
and their labels. Review these for sensitive details before sharing. Field
values and full link destinations stay local. **Review steps** checks the
latest reply in the linked conversation for a code block with the current page code.
If needed, highlight ChatGPT's JSON or paste it in. Review the site, proposed action and
exact text or destination, then click **Run step** once per approved action.
Cancel at any time. The plan can find text, scroll, open an existing link in
a new tab, expand a section or fill an empty text field. Forms, purchases and
account actions require manual interaction. Sites can react to input immediately.
Use trusted pages only. Each list expires after ten minutes. Navigation,
changed targets and unsupported actions require a fresh guide.

**API answers** are optional. In the panel settings, choose **This panel · OpenAI API**
and provide an OpenAI API key. API usage is billed separately. The key stays
in panel memory. **Forget key** clears it. The panel sends your question, any attachment and up to four
prior exchanges to the Responses API with `store: false`. Clear the
conversation to start fresh. Inline answers have no live web search.

Page tools work on active HTTP and HTTPS tabs in regular profiles. Page
excerpts are limited to 16,000 characters. Screen capture briefly uses the
visible tab to crop locally. Only the crop is attached. The longest edge is
limited to 1,600 pixels. Selecting a region keeps it local. Expand the
thumbnail to check the crop. **Ask** shares only the crop and your question
with the selected service. Helium uses the ordinary web interface in a new background tab in this profile.
No API key is needed. Google Lens returns search snippets or matching result
titles. ChatGPT and Perplexity return answer text. Account limits, site changes
or sign-in prompts can interrupt this. **View tab** stops automatic delivery.
After signing in, return to the original page within five minutes to recover
the card. Reloading the page discards the crop. Check for an existing
submission before choosing **Retry**. A filled draft alone does not confirm
the service received the question. **Copy crop** and **Copy question** let you
continue manually after a failure. If a Lens form cannot retain the image
session, use **View tab** to refine your visual search there.
Closing the card closes its untouched background tab. Stopping a request
cannot retract an upload or delete a conversation already on the service.
The **Last used** setting remembers the service choice locally.
Private windows are excluded. Use **×** in the Helium toolbar above the chat to close the panel.

### Identify Windows Build 11

The [Windows x64 Build 11 package](https://github.com/CoolDev09/helium/actions/runs/52399479854/artifacts/18098696115)
includes the unsigned installer, portable ZIP, checksums and `BUILD.txt`.
GitHub keeps this download until January 4, 2027. Sign in to GitHub if prompted.
The source commit is `ace094ef3754c93dfe0d4bc7897fece1b3864b6a`.

Builds 8, 10 and 11 display the same version, `0.23.4.1`.
In Build 11 the Assistant settings include **Show ChatGPT conversations in
the sidebar**. To verify the exact version, compare both the native code
and the bundled interface.
For a per-user installation, run this read-only PowerShell check with
Helium closed. For a portable copy set `$folder` to the directory containing
`chrome.dll` instead.

```powershell
$folder = "$env:LOCALAPPDATA\imput\Helium\Application\0.23.4.1"
$dll = (Get-FileHash -LiteralPath "$folder\chrome.dll" -ErrorAction Stop).Hash
$pak = (Get-FileHash -LiteralPath "$folder\resources.pak" -ErrorAction Stop).Hash
if ($dll -eq 'FF586FBAF654B5E4E357281D5BC1C2DC1E251B2DD7AAF6CEE633BF239932BD78' -and
    $pak -eq 'AC5B00B987B9BFADDDDE91CD2E18A19D3E35714FB1B24955F73E8E03AE6D8DAD') {
    'Build 11 matches both files.'
} elseif ($dll -eq 'F6DC0088656A49D23192B352C48A2564FD7D246B0CD52C00E353D9D847B6A6E8' -and
    $pak -eq 'DDBAECCFFC259FAE34690EE3C8F5D389D21B08F943E81D2C9AC6A94BC43D368A') {
    'Build 10 matches both files.'
} elseif ($dll -eq '0593A66927B71BA62AB5E6E6B77E28D127A14BDCDECFBC6C87C04DD37222ECDA') {
    'Build 8 native code. The screenshot-only update cannot fix the menu crash.'
} else {
    'Different or mixed build. Check the portable package and BUILD.txt.'
}
```

### Test the desktop assistant

Run the offline assistant tests with Node 24 or newer.

```sh
node --test devutils/tests/helium_assistant.test.mjs
```

## Build this fork on Windows

The official downloads below do not include these changes. Follow the
[Windows setup instructions](https://github.com/imputnet/helium-windows/tree/a2c0cdd211aee6263fe5c26de1af7702d48d2a2a#setting-up)
first. From a clean `helium-windows` checkout, use PowerShell to select the
matching Windows packaging revision and this fork's shared browser code.

```powershell
git switch --detach a2c0cdd211aee6263fe5c26de1af7702d48d2a2a
git submodule update --init --recursive
git -C helium-chromium fetch https://github.com/CoolDev09/helium.git perplexity-search
git -C helium-chromium switch --detach FETCH_HEAD
python build.py
if ($LASTEXITCODE -eq 0) { python package.py }
```

The packages appear under `build`. To check the shortcuts in the new browser,
type `C++ & café` and try each key combination. All three should keep the full query
in one tab. Entering `https://example.org/` should still open the website.
The Chromium unit test filter is `OmniboxEditModelPopupTest.SearchShortcut*`.

## Upstream downloads
> [!NOTE]
> Helium is in beta, so unexpected issues may occur.
> Please report them if they haven't already been reported.

The easiest way to download Helium is [helium.computer](https://helium.computer/).
It'll pick a compatible binary for your platform automatically.

The same releases can also be downloaded from source on GitHub:

- [Latest macOS release](https://github.com/imputnet/helium-macos/releases/latest)
- [Latest Linux release](https://github.com/imputnet/helium-linux/releases/latest)
- [Latest Windows release](https://github.com/imputnet/helium-windows/releases/latest)

Helium supports automatic updates on macOS and Windows.

## Helium repos
All Helium packaging, tooling, services, and components are open source
and published on GitHub.

### Platform packaging and tooling
- [Helium for macOS](https://github.com/imputnet/helium-macos)
- [Helium for Linux](https://github.com/imputnet/helium-linux)
- [Helium for Windows](https://github.com/imputnet/helium-windows)

### Web services
[Helium services](https://github.com/imputnet/helium-services) are Helium's
privacy-first cloud services that handle the extension proxy, !bangs, filter
lists, browser updates, crash reports, and etc. The services are self-hostable
and the repo includes exactly what we use and host, down to Ansible playbooks.

### Components
- [Helium uBlock Origin](https://github.com/imputnet/uBlock) is a
Helium-specific fork of uBlock Origin that includes our filters, defaults, and
CNAME uncloaking.

- [Helium onboarding](https://github.com/imputnet/helium-onboarding) includes
the browser setup experience seen at `helium://setup` on first launch.

- [Helium non-free assets](https://github.com/imputnet/helium-nonfree-assets)
repo handles non-free assets used in Helium, such as search engine icons and
icons of other browsers.

### Tooling
- [Chromium tarballs](https://github.com/imputnet/chromium-tarballs) creates
prepared Chromium source archives used by Helium builds.

- [Helium Prism](https://github.com/imputnet/helium-prism) is a Svelte UI
Component library used in onboarding and the landing page.

### Legal documents
[Helium Legal](https://github.com/imputnet/helium-legal) repo includes the
source for [Terms of Use](https://helium.computer/terms) and
[Privacy Policy](https://helium.computer/privacy) documents, along with their
full change history.

## Development
macOS and Linux are our primary development platforms, so they're the
recommended development environment for community contributions.

[> See development docs in macOS repo](https://github.com/imputnet/helium-macos/blob/main/docs/building.md#development-build-and-environment)

Linux packaging includes a similar development script, so the same guide
can be applied there too.

## Contributing
Before contributing to Helium, please read the guidelines in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

### The Chromium project
[The Chromium Project](https://www.chromium.org/) is at the core of Helium,
making it possible in the first place.

### ungoogled-chromium
Helium originally branched off
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium).
Special thanks to everyone behind ungoogled-chromium, they made working with
Chromium much easier.

### Other Chromium projects

Helium includes some patches from other open source Chromium projects:

- [Inox patchset](https://github.com/gcarq/inox-patchset)
- [Debian](https://tracker.debian.org/pkg/chromium-browser)
- [Bromite](https://github.com/bromite/bromite)
- [Iridium Browser](https://iridiumbrowser.de/)
- [Brave](https://github.com/brave/brave-core)

All patches are sorted by vendor in the [patches](patches/) directory of this repo.

## License
All code, patches, modified portions of imported code or patches, and
any other content that is unique to Helium and not imported from other
repositories is licensed under GPL-3.0. See [LICENSE](LICENSE).

Any content imported from other projects retains its original license (for
example, any original unmodified code imported from ungoogled-chromium remains
licensed under their [BSD 3-Clause license](LICENSE.ungoogled_chromium)).
