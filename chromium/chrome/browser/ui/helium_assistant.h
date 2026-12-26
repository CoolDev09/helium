// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

#ifndef CHROME_BROWSER_UI_HELIUM_ASSISTANT_H_
#define CHROME_BROWSER_UI_HELIUM_ASSISTANT_H_

#include <string>
#include <string_view>

namespace content {
class WebContents;
class WebUIConfigMap;
}

namespace helium_assistant {
void Register(content::WebUIConfigMap& configs);
bool Launch(content::WebContents* tab,
            std::string_view task,
            std::u16string selection = {});
}  // namespace helium_assistant
#endif  // CHROME_BROWSER_UI_HELIUM_ASSISTANT_H_
