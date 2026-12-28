// Copyright 2025 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

import '../controls/settings_dropdown_menu.js';
import '../controls/settings_toggle_button.js';
import '../settings_page/settings_section.js';

import {PolymerElement} from 'chrome://resources/polymer/v3_0/polymer/polymer_bundled.min.js';

import {getTemplate} from './appearance_behavior_page.html.js';

export class AppearanceBehaviorPageElement extends PolymerElement {
  static get is() {
    return 'settings-appearance-behavior-page';
  }

  static get properties() {
    return {
      engines_: {
        type: Array,
        value: () => [
          {name: 'Perplexity', value: 'perplexity'},
          {name: 'Google', value: 'google'},
          {name: 'ChatGPT', value: 'chatgpt'},
          {name: 'DuckDuckGo', value: 'duckduckgo'},
          {name: 'Bing', value: 'bing'},
        ],
      },
      selectionTargets_: {
        type: Array,
        value: () => [
          {name: 'New tab', value: 'new'},
          {name: 'Background tab', value: 'background'},
          {name: 'Current tab', value: 'current'},
        ],
      },
      services_: {
        type: Array,
        value: () => [
          {name: 'Last used', value: 'recent'},
          {name: 'ChatGPT', value: 'chatgpt'},
          {name: 'Perplexity', value: 'perplexity'},
          {name: 'Google Lens', value: 'google'},
        ],
      },
      questions_: {
        type: Array,
        value: () => [
          {name: 'Explain the image', value: 'explain'},
          {name: 'Extract the text', value: 'text'},
          {name: 'Translate to English', value: 'translate'},
          {name: 'Solve step by step', value: 'solve'},
        ],
      },
      actions_: {
        type: Array,
        value: () => [
          {name: 'Open assistant', value: 'ask'},
          {name: 'Rewrite selection', value: 'rewrite'},
          {name: 'Ask about screenshot', value: 'capture'},
          {name: 'Off', value: 'off'},
        ],
      },
      themes_: {
        type: Array,
        value: () => [
          {name: 'System', value: 'auto'},
          {name: 'Light', value: 'light'},
          {name: 'Dark', value: 'dark'},
        ],
      },
      backgrounds_: {
        type: Array,
        value: () => [
          {name: 'Plain', value: 'plain'},
          {name: 'Dawn', value: 'dawn'},
          {name: 'Tide', value: 'tide'},
        ],
      },
    };
  }

  static get template() {
    return getTemplate();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'settings-appearance-behavior-page': AppearanceBehaviorPageElement;
  }
}

customElements.define(AppearanceBehaviorPageElement.is, AppearanceBehaviorPageElement);
