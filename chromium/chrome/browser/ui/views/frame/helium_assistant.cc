// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

#include "chrome/browser/ui/helium_assistant.h"

#include <algorithm>
#include <map>
#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/bind_post_task.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "chrome/grit/browser_resources.h"
#include "components/prefs/pref_service.h"
#include "components/sessions/core/session_id.h"
#include "components/split_tabs/split_tab_id.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_controller.h"
#include "content/public/browser/web_ui_data_source.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "content/public/browser/webui_config.h"
#include "content/public/browser/webui_config_map.h"
#include "services/network/public/mojom/content_security_policy.mojom.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/base/webui/web_ui_util.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view.h"
#include "ui/views/view_tracker.h"
#include "ui/views/widget/widget.h"
#include "url/origin.h"

namespace helium_assistant {
namespace {
using content::WebContents;
using views::Widget;

constexpr char kHost[] = "helium-assistant";
// A sidebar guest is never a tab-strip index or a handle accepted by Lookup.
constexpr int kSidebarChat = -1;
constexpr int kChatBarHeight = 84;
constexpr char kSurfaceKey[] = "helium-assistant-surface";

std::string Document(WebContents* tab) {
  return tab->GetPrimaryMainFrame()->GetDocumentToken().ToString();
}

bool IsWebPage(WebContents* tab) {
  return tab && tab->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() &&
         !tab->GetController().GetPendingEntry() &&
         !tab->GetPrimaryMainFrame()->IsErrorDocument();
}

bool ProviderOrigin(const GURL& url, const std::string& service) {
  const std::string origin = url::Origin::Create(url).Serialize();
  return (service == "chatgpt" && origin == "https://chatgpt.com") ||
         (service == "perplexity" && origin == "https://www.perplexity.ai") ||
         (service == "google" && (origin == "https://www.google" ".com" ||
                                  origin == "https://lens.google" ".com"));
}

// Only WebContents created here get a Surface. Opening the same URL in a
// normal tab never grants access to captures, other tabs or page operations.
class Surface : public base::SupportsUserData::Data,
                public content::WebContentsObserver {
 public:
  Surface(BrowserWindowInterface* owner, Widget* popup, bool capture)
      : browser(owner->GetWeakPtr()),
        widget(popup->GetWeakPtr()),
        snip(capture) {
    timer_.Start(FROM_HERE, base::Milliseconds(200), this, &Surface::Layout);
  }

  static Surface* Get(WebContents* contents) {
    return contents ? static_cast<Surface*>(contents->GetUserData(kSurfaceKey))
                    : nullptr;
  }

  TabStripModel* tabs() const {
    return browser ? browser->GetTabStripModel() : nullptr;
  }

  WebContents* Active() const {
    return tabs() ? tabs()->GetActiveWebContents() : nullptr;
  }

  int Remember(WebContents* tab) {
    for (auto& [id, known] : handles_) {
      if (known.get() == tab) {
        return id;
      }
    }
    handles_[++last_] = tab->GetWeakPtr();
    return last_;
  }

  WebContents* Lookup(int id) const {
    auto it = handles_.find(id);
    if (!tabs() || it == handles_.end() || !it->second ||
        tabs()->GetIndexOfWebContents(it->second.get()) < 0) {
      return nullptr;
    }
    return it->second.get();
  }

  base::Value Describe(WebContents* tab) {
    int index = tabs()->GetIndexOfWebContents(tab);
    base::DictValue info;
    info.Set("id", Remember(tab));
    info.Set("windowId", browser->GetSessionID().id());
    info.Set("active", Active() == tab);
    info.Set("url", tab->GetLastCommittedURL().spec());
    info.Set("documentId", Document(tab));
    info.Set("pendingUrl", !!tab->GetController().GetPendingEntry());
    info.Set("status", tab->IsLoading() ? "loading" : "complete");
    info.Set("unreachable", tab->GetPrimaryMainFrame()->IsErrorDocument());
    info.Set("splitViewId", tabs()->GetSplitForTab(index) ? 0 : -1);
    info.Set("pinned", tabs()->IsTabPinned(index));
    info.Set("viewed", tab == web_contents() && viewed_);
    return base::Value(std::move(info));
  }

  // The signed-in site is a separate top-level WebContents, in the regular
  // profile. It never gets a Surface, WebUI bindings or access to the source.
  // Keep the trusted navigation bar outside of its bounds, even on redirects.
  bool ChatPage() const {
    auto* page = web_contents();
    return !snip && page && !page->IsCrashed() &&
           ProviderOrigin(page->GetLastCommittedURL(), "chatgpt") &&
           !page->GetLastCommittedURL().path().starts_with("/auth/") &&
           !page->GetPrimaryMainFrame()->IsErrorDocument();
  }

  void LayoutChat(const gfx::Size& size) {
    if (!tools || snip) {
      return;
    }
    const bool show = chat && showing_chat && ChatPage();
    const int top = std::min(kChatBarHeight, size.height());
    tools.view()->SetBounds(0, 0, size.width(), show ? top : size.height());
    if (chat) {
      chat.view()->SetBounds(0, top, size.width(), size.height() - top);
      chat.view()->SetVisible(show);
    }
  }

  void PrimaryPageChanged(content::Page& page) override {
    if (!snip && widget && !widget->IsClosed() && chat) {
      LayoutChat(widget->GetClientAreaBoundsInScreen().size());
    }
  }

  void HideChat() {
    showing_chat = false;
    if (chat) {
      chat.view()->SetVisible(false);
    }
  }

  void ResetChat() {
    HideChat();
    Observe(nullptr);
    if (chat) {
      auto* guest = chat.view();
      chat.SetView(nullptr);
      widget->GetContentsView()->RemoveChildViewT(guest).reset();
    }
  }

  void ShowChat() {
    if (!chat || !web_contents()) {
      ResetChat();
      auto* guest = widget->GetContentsView()->AddChildView(
          std::make_unique<views::WebView>(browser->GetProfile()));
      guest->SetVisible(false);
      chat.SetView(guest);
      const GURL start("https://chatgpt.com/");
      Observe(guest->GetWebContents(start));
      guest->LoadInitialURL(start);
    }
    showing_chat = true;
    Layout();
    if (ChatPage()) {
      web_contents()->Focus();
    }
  }

  base::Value DescribeChat() {
    auto* page = web_contents();
    const GURL& url = page->GetLastCommittedURL();
    const bool allowed = ChatPage();
    const bool pending = !!page->GetController().GetPendingEntry();
    base::DictValue info;
    info.Set("id", kSidebarChat);
    info.Set("windowId", browser->GetSessionID().id());
    info.Set("active", showing_chat);
    info.Set("embedded", true);
    info.Set("documentId", Document(page));
    // Never pass an account redirect, auth query string or fragment to WebUI.
    info.Set("url", allowed && !url.has_query() && !url.has_ref()
                        ? url.spec() : std::string());
    info.Set("pendingUrl", pending);
    info.Set("status", page->IsLoading() ? "loading" : "complete");
    info.Set("unreachable", page->IsCrashed() ||
                                page->GetPrimaryMainFrame()->IsErrorDocument());
    info.Set("outside", !allowed && !pending && !url.is_empty() && !url.IsAboutBlank());
    info.Set("visible", chat && chat.view()->GetVisible());
    return base::Value(std::move(info));
  }

  void OnVisibilityChanged(content::Visibility visibility) override {
    if (snip && visibility == content::Visibility::VISIBLE) {
      viewed_ = true;
    }
  }

  void Own(WebContents* tab, const std::string& provider) {
    Observe(tab);
    service = provider;
    viewed_ = tab->GetVisibility() == content::Visibility::VISIBLE;
  }

  bool Owns(WebContents* tab) const {
    return tab && web_contents() == tab && !viewed_ && tab != Active() &&
           SourceValid() &&
           tab->GetVisibility() != content::Visibility::VISIBLE &&
           !tabs()->GetSplitForTab(tabs()->GetIndexOfWebContents(tab)) &&
           ProviderOrigin(tab->GetLastCommittedURL(), service);
  }

  void BeginReview() {
    Observe(nullptr);
    review_started = base::TimeTicks::Now();
    widget->Hide();
  }

  void Release() {
    WebContents* tab = web_contents();
    int index = tabs() && tab ? tabs()->GetIndexOfWebContents(tab) : -1;
    Observe(nullptr);
    if (index < 0 || viewed_ || tab == Active() ||
        tab->GetVisibility() == content::Visibility::VISIBLE ||
        tabs()->GetSplitForTab(index)) {
      return;
    }
    const GURL& url = tab->GetVisibleURL();
    if (ProviderOrigin(url, service) || url.IsAboutBlank()) {
      tabs()->CloseWebContentsAt(index, 0);
    }
  }

  bool SourceValid() const {
    return Active() && Lookup(source) == Active() &&
           Document(Active()) == original && IsWebPage(Active());
  }

  void Close() {
    if (snip) {
      Release();
    }
    if (widget) {
      widget->Close();
    }
  }

  void Layout() {
    if (!widget || widget->IsClosed()) {
      return;
    }
    // Explicit View tab hands control to the user. Hide the crop while they
    // sign in. Restore it only on the same captured document, for a bounded
    // time, and never resume submission automatically.
    if (snip && !review_started.is_null()) {
      auto* page = Lookup(source);
      if (!page || !IsWebPage(page) || Document(page) != original ||
          base::TimeTicks::Now() - review_started > base::Minutes(5)) {
        Close();
        return;
      }
      if (Active() != page) {
        return;
      }
      review_started = base::TimeTicks();
      widget->Show();
    }
    if (!Active() || (snip && !SourceValid())) {
      Close();
      return;
    }
    gfx::Rect area = Active()->GetContainerBounds();
    // Keep the ChatGPT composer unobstructed while it occupies the
    // second pane. Anchor the assistant to the original document.
    if (!snip && Active() == Lookup(partner)) {
      if (auto* original_tab = Lookup(source)) {
        const auto split = tabs()->GetSplitForTab(
            tabs()->GetIndexOfWebContents(original_tab));
        if (split && split == tabs()->GetSplitForTab(tabs()->active_index())) {
          area = original_tab->GetContainerBounds();
        }
      }
    }
    if (area.IsEmpty()) {
      return;
    }
    gfx::Rect bounds(area);
    if (!snip) {
      auto* settings = browser->GetProfile()->GetPrefs();
      const auto& width = settings->GetString("helium.assistant.sideWidth");
      const int desired = width == "360" ? 360 : width == "520" ? 520 : 420;
      const int limit = std::min(area.width(), std::max(340, area.width() * 3 / 5));
      bounds.set_width(std::min(desired, limit));
      if (!settings->GetBoolean("helium.assistant.sideLeft")) {
        bounds.set_x(area.right() - bounds.width());
      }
    } else if (card_height) {
      bounds.set_size(gfx::Size(std::min(374, area.width()),
                                std::min(card_height, area.height())));
      int right = area.x() + region.right() + 12;
      int left = area.x() + region.x() - bounds.width() - 12;
      int x = right + bounds.width() <= area.right() ? right : left;
      int y = area.y() + region.y();
      if (x < area.x()) {
        x = area.x() + region.x();
        y = area.y() + region.bottom() + 12;
        if (y + bounds.height() > area.bottom()) {
          y = area.y() + region.y() - bounds.height() - 12;
        }
      }
      bounds.set_origin(gfx::Point(x, y));
      bounds.AdjustToFit(area);
    }
    if (widget->GetWindowBoundsInScreen() != bounds) {
      widget->SetBounds(bounds);
    }
    if (!snip && widget && !widget->IsClosed()) {
      LayoutChat(bounds.size());
    }
  }

  views::ViewTracker tools;
  views::ViewTracker chat;
  bool showing_chat = false;
  base::WeakPtr<BrowserWindowInterface> browser;
  base::WeakPtr<Widget> widget;
  const bool snip;
  int source = 0;
  int partner = 0;
  int card_height = 0;
  gfx::Rect region;
  std::string original;
  std::string service;
  base::Value job;
  bool snapshot_taken = false;
  base::TimeTicks review_started;

 private:
  int last_ = 0;
  bool viewed_ = false;
  std::map<int, base::WeakPtr<WebContents>> handles_;
  base::RepeatingTimer timer_;
};

using Key = std::pair<int, bool>;
auto& Surfaces() {
  static base::NoDestructor<std::map<Key, base::WeakPtr<WebContents>>> surfaces;
  return *surfaces;
}

bool Show(WebContents* tab, std::string_view task, std::u16string selection,
          bool from_home) {
  if (!tab || !Profile::FromBrowserContext(tab->GetBrowserContext())->IsRegularProfile()) {
    return false;
  }
  auto* browser = GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab);
  if (!browser || browser->GetTabStripModel()->GetActiveWebContents() != tab) {
    return false;
  }
  auto* frame = BrowserView::GetBrowserViewForBrowser(browser);
  const bool snip = task == "capture";
  if (!frame || !frame->GetWidget() || (snip && !IsWebPage(tab))) {
    return false;
  }
  auto& holder = Surfaces()[{browser->GetSessionID().id(), snip}];
  Surface* surface = Surface::Get(holder.get());
  if (surface && surface->widget && !surface->widget->IsClosed() && snip) {
    surface->Close();
    surface = nullptr;
  }
  if (!surface || !surface->widget || surface->widget->IsClosed()) {
    Widget::InitParams params(Widget::InitParams::NATIVE_WIDGET_OWNS_WIDGET,
                              Widget::InitParams::TYPE_POPUP);
    params.SetParent(frame->GetWidget());
    params.activatable = Widget::InitParams::Activatable::kYes;
    params.bounds = tab->GetContainerBounds();
    auto* widget = new Widget();
    widget->Init(std::move(params));
    auto web_view = std::make_unique<views::WebView>(browser->GetProfile());
    auto* view = snip ? widget->SetContentsView(std::move(web_view))
                      : widget->SetContentsView(std::make_unique<views::View>())
                            ->AddChildView(std::move(web_view));
    const GURL url(snip ? "chrome://helium-assistant/snip.html"
                        : "chrome://helium-assistant/panel.html");
    WebContents* contents = view->GetWebContents(url);
    holder = contents->GetWeakPtr();
    auto state = std::make_unique<Surface>(browser, widget, snip);
    surface = state.get();
    if (!snip) {
      surface->tools.SetView(view);
    }
    contents->SetUserData(kSurfaceKey, std::move(state));
    view->LoadInitialURL(url);
  }
  surface->source = surface->Remember(tab);
  surface->original = Document(tab);
  base::DictValue job;
  job.Set("tabId", surface->source);
  job.Set("documentId", surface->original);
  job.Set("task", task);
  job.Set("clipped", selection.size() > 16000);
  job.Set("selection", base::UTF16ToUTF8(selection.substr(0, 16000)));
  job.Set("fromHome", from_home || !IsWebPage(tab));
  surface->job = base::Value(std::move(job));
  surface->Layout();
  if (!snip) {
    surface->widget->Show();
    surface->widget->Activate();
    holder->Focus();
  }
  return true;
}

std::string String(const base::DictValue& data, std::string_view key) {
  const auto* value = data.FindString(key);
  return value ? *value : std::string();
}

int Number(const base::DictValue& data, std::string_view key) {
  return data.FindInt(key).value_or(0);
}

// Expose only the assistant's non-secret profile settings to its own WebUI.
base::Value AssistantOptions(PrefService* prefs) {
  base::DictValue options;
  options.Set("sidebar", prefs->GetBoolean("helium.assistant.sidebar"));
  options.Set("sideLeft", prefs->GetBoolean("helium.assistant.sideLeft"));
  options.Set("sideWidth", prefs->GetString("helium.assistant.sideWidth"));
  options.Set("showWrite", prefs->GetBoolean("helium.assistant.showWrite"));
  options.Set("showStudy", prefs->GetBoolean("helium.assistant.showStudy"));
  options.Set("showResearch", prefs->GetBoolean("helium.assistant.showResearch"));
  options.Set("showImage", prefs->GetBoolean("helium.assistant.showImage"));
  options.Set("enter", prefs->GetString("helium.assistant.enter"));
  options.Set("shiftEnter", prefs->GetString("helium.assistant.shiftEnter"));
  options.Set("ctrlEnter", prefs->GetString("helium.assistant.ctrlEnter"));
  options.Set("autoPage", prefs->GetBoolean("helium.assistant.autoPage"));
  options.Set("drafts", prefs->GetBoolean("helium.assistant.drafts"));
  options.Set("apps", prefs->GetBoolean("helium.assistant.apps"));
  options.Set("guide", prefs->GetBoolean("helium.assistant.guide"));
  options.Set("inline", prefs->GetBoolean("helium.assistant.inline"));
  options.Set("provider", prefs->GetString("helium.assistant.provider"));
  options.Set("shotTimeout", prefs->GetString("helium.assistant.shotTimeout"));
  options.Set("shotEnter", prefs->GetBoolean("helium.assistant.shotEnter"));
  options.Set("showKeys", prefs->GetBoolean("helium.assistant.showKeys"));
  options.Set("imageTask", prefs->GetString("helium.assistant.imageTask"));
  options.Set("altA", prefs->GetString("helium.assistant.altA"));
  options.Set("altW", prefs->GetString("helium.assistant.altW"));
  options.Set("altS", prefs->GetString("helium.assistant.altS"));
  options.Set("theme", prefs->GetString("helium.assistant.theme"));
  options.Set("background", prefs->GetString("helium.assistant.background"));
  options.Set("showTools", prefs->GetBoolean("helium.assistant.showTools"));
  options.Set("showLinks", prefs->GetBoolean("helium.assistant.showLinks"));
  options.Set("showAssistant", prefs->GetBoolean("helium.assistant.showAssistant"));
  return base::Value(std::move(options));
}

class Handler : public content::WebUIMessageHandler {
 public:
  void RegisterMessages() override {
    web_ui()->RegisterMessageCallback("helium", base::BindRepeating(
        &Handler::Handle, base::Unretained(this)));
  }

  void OnJavascriptDisallowed() override {
    weak_factory_.InvalidateWeakPtrs();
  }

 private:
  void Fail(const std::string& id) {
    RejectJavascriptCallback(base::Value(id),
        base::Value("This page or tab changed. Open the assistant again."));
  }

  void Handle(const base::ListValue& args) {
    if (args.size() != 3 || !args[0].is_string() ||
        !args[1].is_string() || !args[2].is_dict()) {
      return;
    }
    AllowJavascript();
    const auto& id = args[0].GetString();
    const auto& op = args[1].GetString();
    const auto& data = args[2].GetDict();
    WebContents* contents = web_ui()->GetWebContents();
    auto* self = Surface::Get(contents);
    // The new-tab navigation entry can expose chrome://newtab/ as its
    // virtual URL. Only trust the committed, live WebUI main frame.
    auto* frame = web_ui()->GetRenderFrameHost();
    if (!frame || frame != contents->GetPrimaryMainFrame()) {
      return Fail(id);
    }
    const GURL& url = frame->GetLastCommittedURL();
    if (!url.SchemeIs("chrome") || url.host() != kHost ||
        !Profile::FromBrowserContext(contents->GetBrowserContext())->IsRegularProfile()) {
      return Fail(id);
    }
    auto reply = [this, &id](base::Value value) {
      ResolveJavascriptCallback(base::Value(id), value);
    };
    auto* prefs = Profile::FromBrowserContext(contents->GetBrowserContext())->GetPrefs();
    const bool home = !self && url.path() == "/";
    const bool panel = self && !self->snip && url.path() == "/panel.html";
    if (op == "options" && (home || panel || (self && self->snip))) {
      return reply(AssistantOptions(prefs));
    }
    if (op == "settings" && (home || panel)) {
      auto* owner = panel ? self->browser.get()
                          : GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(contents);
      if (!owner) {
        return Fail(id);
      }
      NavigateParams params(owner, GURL("chrome://settings/appearance"),
                            ui::PAGE_TRANSITION_AUTO_BOOKMARK);
      params.disposition = panel ? ui::mojom::WindowOpenDisposition::kNewWindow
                                 : ui::mojom::WindowOpenDisposition::kNewForegroundTab;
      Navigate(&params);
      return reply(base::Value(!!params.navigated_or_inserted_contents));
    }
    if (op == "saveOptions" && (home || panel)) {
      // The existing Customize and panel dialogs share these settings.
      // Local data from older builds must never overwrite explicit choices.
      const bool migrate = data.FindBool("migrate").value_or(false);
      auto writable = [prefs, migrate](const char* key) {
        return !migrate || !prefs->HasPrefPath(key);
      };
      if (home) {
        const auto theme = String(data, "theme");
        if ((theme == "auto" || theme == "light" || theme == "dark") &&
            writable("helium.assistant.theme")) {
          prefs->SetString("helium.assistant.theme", theme);
        }
        const auto background = String(data, "background");
        if ((background == "plain" || background == "tide" || background == "dawn") &&
            writable("helium.assistant.background")) {
          prefs->SetString("helium.assistant.background", background);
        }
        if (auto value = data.FindBool("showLinks"); value && writable("helium.assistant.showLinks")) {
          prefs->SetBoolean("helium.assistant.showLinks", *value);
        }
        if (auto value = data.FindBool("showTools"); value && writable("helium.assistant.showTools")) {
          prefs->SetBoolean("helium.assistant.showTools", *value);
        }
      } else {
        if (auto value = data.FindBool("sidebar"); value && !migrate) {
          prefs->SetBoolean("helium.assistant.sidebar", *value);
        }
        if (auto value = data.FindBool("autoPage"); value && writable("helium.assistant.autoPage")) {
          prefs->SetBoolean("helium.assistant.autoPage", *value);
        }
        if (auto value = data.FindBool("drafts"); value && writable("helium.assistant.drafts")) {
          prefs->SetBoolean("helium.assistant.drafts", *value);
        }
      }
      return reply(AssistantOptions(prefs));
    }
    if (!self) {
      if (op != "home" || url.path() != "/") {
        return Fail(id);
      }
      return reply(base::Value(Show(contents, String(data, "task"),
                  base::UTF8ToUTF16(String(data, "text")), true)));
    }
    if (!self->widget || self->widget->IsClosed() || !self->Active() ||
        url.path() != (self->snip ? "/snip.html" : "/panel.html")) {
      return Fail(id);
    }
    if (op == "close") {
      reply(base::Value(true));
      return self->Close();
    }
    if (self->snip && !self->SourceValid()) {
      return Fail(id);
    }
    auto* active = self->Active();
    WebContents* tab = self->Lookup(Number(data, "id"));
    if (panel && op == "sidebar") {
      const auto mode = String(data, "mode");
      if (mode == "hide" || mode == "reset") {
        if (mode == "reset") {
          self->ResetChat();
        } else {
          self->HideChat();
        }
        self->Layout();
        contents->Focus();
        return reply(base::Value(true));
      }
      if ((mode != "show" && mode != "reload") ||
          !prefs->GetBoolean("helium.assistant.sidebar")) {
        return Fail(id);
      }
      if (mode == "reload") {
        self->ResetChat();
      }
      self->ShowChat();
      return reply(self->DescribeChat());
    }
    if (panel && Number(data, "id") == kSidebarChat && self->web_contents()) {
      if (op == "tab") {
        return reply(self->DescribeChat());
      }
      if (op == "page" && self->ChatPage() && IsWebPage(self->web_contents()) &&
          prefs->GetBoolean("helium.assistant.sidebar")) {
        return Page(id, self, self->web_contents(), data);
      }
      return Fail(id);
    }
    if (op == "active") {
      return reply(self->Describe(active));
    }
    if (op == "tab" && tab) {
      return reply(self->Describe(tab));
    }
    if (op == "take" && !self->snip) {
      return reply(std::exchange(self->job, base::Value()));
    }
    if (op == "capture" && !self->snip && active == tab) {
      return reply(base::Value(Launch(tab, "capture")));
    }
    if (op == "snapshot" && self->snip && !self->snapshot_taken) {
      auto* view = active->GetRenderWidgetHostView();
      if (!view) {
        return Fail(id);
      }
      self->snapshot_taken = true;
      view->CopyFromSurface(gfx::Rect(), gfx::Size(), base::Seconds(5),
          base::BindPostTaskToCurrentDefault(
              base::BindOnce(&Handler::Captured, weak_factory_.GetWeakPtr(), id)));
      return;
    }
    if (op == "resize" && self->snip && self->snapshot_taken) {
      if (!self->card_height) {
        self->region = gfx::Rect(
            std::clamp(Number(data, "x"), 0, 65535),
            std::clamp(Number(data, "y"), 0, 65535),
            std::clamp(Number(data, "w"), 0, 65535),
            std::clamp(Number(data, "h"), 0, 65535));
      }
      self->card_height = std::clamp(Number(data, "height"), 165, 740);
      self->Layout();
      return reply(base::Value(true));
    }
    if (op == "release" && self->snip) {
      self->Release();
      return reply(base::Value(true));
    }
    if (op == "activate" && tab &&
        (!self->snip || tab == self->web_contents())) {
      if (self->snip) {
        self->BeginReview();
      }
      self->tabs()->ActivateTabAt(self->tabs()->GetIndexOfWebContents(tab));
      return reply(base::Value(true));
    }
    if (op == "open") {
      GURL destination(String(data, "url"));
      const std::string provider = String(data, "provider");
      if (!destination.SchemeIsHTTPOrHTTPS() || !destination.is_valid() ||
          destination.has_username() || destination.has_password() ||
          (self->snip && (!self->card_height || self->web_contents() ||
                         !ProviderOrigin(destination, provider)))) {
        return Fail(id);
      }
      const bool window = !self->snip && data.FindBool("window").value_or(false);
      NavigateParams params(self->browser.get(), destination,
                            ui::PAGE_TRANSITION_AUTO_BOOKMARK);
      using Disposition = ui::mojom::WindowOpenDisposition;
      params.disposition = Disposition::kNewForegroundTab;
      if (self->snip) {
        params.disposition = Disposition::kNewBackgroundTab;
      } else if (window) {
        params.disposition = Disposition::kNewWindow;
      } else if (tab == active && ProviderOrigin(destination, "chatgpt") &&
                 prefs->GetBoolean("helium.assistant.split")) {
        const int index = self->tabs()->active_index();
        if (!self->tabs()->IsTabPinned(index) &&
            !self->tabs()->GetSplitForTab(index)) {
          self->source = self->Remember(active);
          params.source_contents = active;
          params.disposition = Disposition::kNewSplitView;
        }
      }
      Navigate(&params);
      WebContents* opened = params.navigated_or_inserted_contents;
      if (window) {
        return reply(base::Value(!!opened));
      }
      if (!opened || opened == active || !self->tabs() ||
          self->tabs()->GetIndexOfWebContents(opened) < 0) {
        return Fail(id);
      }
      if (self->snip) {
        self->Own(opened, provider);
      } else if (ProviderOrigin(destination, "chatgpt")) {
        self->partner = self->Remember(opened);
      }
      return reply(self->Describe(opened));
    }
    if (op == "page" && IsWebPage(tab)) {
      return Page(id, self, tab, data);
    }
    Fail(id);
  }

  void Captured(const std::string& id, const content::CopyFromSurfaceResult& result) {
    auto* self = Surface::Get(web_ui()->GetWebContents());
    if (!self || !self->widget || self->widget->IsClosed() ||
        !self->SourceValid() || !result.has_value() || result->bitmap.drawsNothing()) {
      return Fail(id);
    }
    self->Layout();
    self->widget->Show();
    self->widget->Activate();
    web_ui()->GetWebContents()->Focus();
    ResolveJavascriptCallback(base::Value(id),
                              base::Value(webui::GetBitmapDataUrl(result->bitmap)));
  }

  // No executable text comes from the WebUI. Only these packaged functions
  // can run, and arguments are JSON values in the Chrome isolated world.
  void Page(const std::string& id, Surface* self, WebContents* tab,
            const base::DictValue& data) {
    const std::string action = String(data, "action");
    const std::string document = Document(tab);
    const auto* arguments = data.FindList("args");
    if (!arguments || String(data, "documentId") != document) {
      return Fail(id);
    }
    if (self->snip) {
      if (action != "providerStep" || !self->Owns(tab) ||
          arguments->size() != 5 || !(*arguments)[0].is_string() ||
          (*arguments)[0].GetString() != self->service) {
        return Fail(id);
      }
    } else if (action == "startDraft" || action == "draftStatus" ||
               action == "cancelDraft" || action == "selectedReply") {
      const bool embedded = tab == self->web_contents();
      const bool writing = action == "startDraft" || action == "draftStatus";
      const auto& url = tab->GetLastCommittedURL();
      if (!ProviderOrigin(url, "chatgpt") || url.has_query() || url.has_ref() ||
          (embedded && writing && !self->showing_chat) ||
          (!embedded && (tab != self->Lookup(self->partner) ||
                          (writing && self->Active() != tab)))) {
        return Fail(id);
      }
      if (writing) {
        auto* source = self->Lookup(Number(data, "sourceId"));
        if (!source || Document(source) != String(data, "sourceDocument") ||
            source->GetLastCommittedURL().spec() != String(data, "sourceUrl") ||
            source->GetController().GetPendingEntry() ||
            (embedded && source != self->Active()) ||
            !self->browser->GetProfile()->GetPrefs()->GetBoolean("helium.assistant.drafts")) {
          return Fail(id);
        }
      }
    } else if (tab == self->web_contents() || self->Active() != tab ||
               (action != "readContext" && action != "replaceSelection" &&
                action != "listControls" && action != "runControl")) {
      return Fail(id);
    }
    auto json = base::WriteJson(*arguments);
    if (!json) {
      return Fail(id);
    }
    std::string script = ui::ResourceBundle::GetSharedInstance()
                             .LoadDataResourceString(IDR_HELIUM_ACTIONS_JS);
    base::ReplaceSubstringsAfterOffset(&script, 0, "export ", "");
    script = "(() => {\n" + script + "\nreturn " + action + "(..." + *json + ");})()";
    tab->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(script),
        base::BindOnce(&Handler::Returned, weak_factory_.GetWeakPtr(),
                       id, tab->GetWeakPtr(), document),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void Returned(const std::string& id, base::WeakPtr<WebContents> tab,
                const std::string& document, base::Value result) {
    if (!tab || Document(tab.get()) != document) {
      return Fail(id);
    }
    ResolveJavascriptCallback(base::Value(id), result);
  }

  base::WeakPtrFactory<Handler> weak_factory_{this};
};

class AssistantUI : public content::WebUIController {
 public:
  WEB_UI_CONTROLLER_TYPE_DECL();

  explicit AssistantUI(content::WebUI* web_ui) : WebUIController(web_ui) {
    auto* source = content::WebUIDataSource::CreateAndAdd(
        web_ui->GetWebContents()->GetBrowserContext(), kHost);
    source->SetDefaultResource(IDR_HELIUM_HOME_HTML);
    source->AddResourcePath("home.js", IDR_HELIUM_HOME_JS);
    source->AddResourcePath("panel.html", IDR_HELIUM_PANEL_HTML);
    source->AddResourcePath("panel.js", IDR_HELIUM_PANEL_JS);
    source->AddResourcePath("snip.html", IDR_HELIUM_SNIP_HTML);
    source->AddResourcePath("snip.js", IDR_HELIUM_SNIP_JS);
    source->AddResourcePath("core.js", IDR_HELIUM_CORE_JS);
    source->AddResourcePath("ui.js", IDR_HELIUM_UI_JS);
    source->AddResourcePath("ui.css", IDR_HELIUM_UI_CSS);
    source->AddResourcePath("native.js", IDR_HELIUM_NATIVE_JS);
    source->AddResourcePath("providers.js", IDR_HELIUM_PROVIDERS_JS);
    source->AddResourcePath("capture.js", IDR_HELIUM_CAPTURE_JS);
    source->AddResourcePath("guide.js", IDR_HELIUM_GUIDE_JS);
    source->AddResourcePath("bridge.js", IDR_HELIUM_BRIDGE_JS);
    using Directive = network::mojom::CSPDirectiveName;
    source->OverrideContentSecurityPolicy(Directive::ImgSrc, "img-src 'self' data: blob:;");
    source->OverrideContentSecurityPolicy(Directive::ConnectSrc,
                                          "connect-src 'self' https://api.openai.com;");
    web_ui->AddMessageHandler(std::make_unique<Handler>());
  }
};

WEB_UI_CONTROLLER_TYPE_IMPL(AssistantUI)
}  // namespace

void Register(content::WebUIConfigMap& configs) {
  configs.AddWebUIConfig(
      std::make_unique<content::DefaultWebUIConfig<AssistantUI>>("chrome", kHost));
}

bool Launch(content::WebContents* tab, std::string_view task,
            std::u16string selection) {
  return Show(tab, task, std::move(selection), false);
}
}  // namespace helium_assistant
