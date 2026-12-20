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

| Key | Destination |
| --- | --- |
| Enter | Perplexity |
| Shift+Enter | Google |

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

The new tab page has a Perplexity search field with the same Enter and
Shift+Enter shortcuts for queries. Use the browser address bar for bookmarks,
site search keywords, internal pages and bangs. Choose **Customize** to switch
between dark, light and system colors, change backgrounds or hide shortcuts.

| Action | How to use it |
| --- | --- |
| Open ChatGPT | Click the speech bubble in the toolbar or press **Alt+Shift+A**. |
| Ask about a region | On a regular web page press **Alt+Shift+S**, then drag. Escape cancels. Review the cropped image in the sidebar. |
| Analyze a saved image | Paste or drop it into the sidebar composer, or use the picture button. |
| Ask about text | Select a passage and right-click it. Choose Explain, Translate, Rewrite, Quiz me, Check claims or Ask about selection. |
| Summarize a page | Open the panel from the toolbar and choose Summarize. Review or edit the excerpt before sending. |
| Start a draft | On a new tab, type a topic and choose Write, Study or Research. |

**ChatGPT web** is the default. A short, typed question opens in a ChatGPT URL
in split view where supported, with a regular tab as the fallback. URLs can
appear in browser history. For excerpts and long prompts, **Copy & open**
replaces your clipboard contents. Paste into ChatGPT and send. For an image,
paste the image first, then use **Copy question** to paste the question too.
Use your usual ChatGPT sign-in. The extension does not access your login.

**Inline answers** are optional. In the panel settings, choose **This panel**
and provide an OpenAI API key. API usage is billed separately. The key stays
in panel memory. **Forget key** clears it and requests removal of the optional
API permission. The panel sends your question, any attachment and up to four
prior exchanges to the Responses API with `store: false`. Clear the
conversation to start fresh. Inline answers have no live web search.

Page tools use temporary active-tab access on HTTP and HTTPS pages. After
navigating, click the toolbar button again if access has expired. Page
excerpts are limited to 16,000 characters. Screen capture briefly uses the
visible tab to crop locally. Only the crop is attached. The longest edge is
limited to 1,600 pixels. Nothing is sent to ChatGPT when you select a region.
Private windows are excluded. Disable **Ask ChatGPT for Helium** on the
extensions page to turn off the assistant and its new tab page.

### Try the assistant without compiling

On a Chromium-based desktop browser with side panel support (137 or later),
open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**
and select the extracted folder containing `manifest.json` or the
[assistant source folder](chromium/chrome/browser/resources/helium_assistant).
Pin the extension from the extensions menu. The unpacked version supplies the
new tab page and ChatGPT tools. Changing the native toolbar, compact layout
defaults and address bar shortcuts requires a build of this fork.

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
type `C++ & café` and try each key combination. Both should keep the full query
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
